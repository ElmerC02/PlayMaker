// server/server.js
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const app = express();
const cron = require("node-cron");

const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

const ALLOWED_ORIGINS = new Set([
  "https://eocyber.net",           // main domain ✅
  "https://www.eocyber.net",       // if you ever use ww w
  "https://proxy.eocyber.net",
  "https://api.eocyber.net",
  "https://playmaker.eocyber.net",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://localhost:5501",
  "http://localhost:5502",
  "http://127.0.0.1:5500",
  "http://127.0.0.1:5501",
  "http://127.0.0.1:5502",
  "http://127.0.0.1:8080"
]);

app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true); // allow internal or server calls
      if (ALLOWED_ORIGINS.has(origin)) return cb(null, true);
      console.warn("❌ Blocked CORS from:", origin);
      return cb(new Error("CORS: origin not allowed"));
    },
    credentials: true,
  })
);



// Preflight
app.options("*", cors());

// Parse JSON + forms
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/* ================ POSTGRES ================ */
const DATABASE_URL = process.env.DATABASE_URL || "";
const DB_REQUIRES_SSL = DATABASE_URL && !/localhost|127\.0\.0\.1/i.test(DATABASE_URL);
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DB_REQUIRES_SSL ? { rejectUnauthorized: false } : false,
});

// optional: connection test on boot
pool
  .query("SELECT 1")
  .then(() => console.log("✅ Connected to Postgres"))
  .catch((e) => console.error("❌ Postgres connection failed:", e.message));

/* ============== ADMIN (1A) ============== */
const ADMIN_KEY = process.env.ADMIN_KEY || "";

/* ================ HEALTH ================= */
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false, error: "db_unreachable" });
  }
});

/* =============== WALLET (PlayCoins) =============== */

const asPositiveInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Call the SQL function credit_debit_wallet once
async function applyWalletDelta({ user_id, amount, reason, meta = {} }) {
  const sql = `SELECT new_balance FROM credit_debit_wallet($1::uuid, $2::int, $3::text, $4::jsonb)`;
  const { rows } = await pool.query(sql, [user_id, amount, reason || "misc", meta]);
  return rows[0]?.new_balance ?? null;
}

app.get("/api/rewards/coins/status/:userId", async (req, res) => {
  const userId = String(req.params.userId);
  const drop = currentDropUtc();
  const nextDrop = new Date(drop.getTime() + 12 * 60 * 60 * 1000);

  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO user_coin_rewards (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const r = await client.query(
      `SELECT last_claimed_drop_at FROM user_coin_rewards WHERE user_id=$1`,
      [userId]
    );

    const last = r.rows[0]?.last_claimed_drop_at ? new Date(r.rows[0].last_claimed_drop_at) : null;
    const eligible = !(last && last.getTime() >= drop.getTime());

    res.json({
      ok: true,
      eligible,
      amount: eligible ? 200 : 0,
      dropAt: drop.toISOString(),
      nextDropAt: nextDrop.toISOString(),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  } finally {
    client.release();
  }
});

app.post("/api/rewards/coins/claim/:userId", async (req, res) => {
  const userId = String(req.params.userId);
  const drop = currentDropUtc();

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO user_coin_rewards (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const tr = await client.query(
      `SELECT last_claimed_drop_at
       FROM user_coin_rewards
       WHERE user_id=$1
       FOR UPDATE`,
      [userId]
    );

    const last = tr.rows[0]?.last_claimed_drop_at ? new Date(tr.rows[0].last_claimed_drop_at) : null;
    if (last && last.getTime() >= drop.getTime()) {
      await client.query("ROLLBACK");
      return res.json({ ok: true, claimed: 0, reason: "already_claimed" });
    }

    // ensure wallet row exists
    await client.query(
      `INSERT INTO user_wallets (user_id, balance, updated_at)
       VALUES ($1, 0, now())
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    // add 200 coins
    const up = await client.query(
      `UPDATE user_wallets
       SET balance = balance + 200,
           updated_at = now()
       WHERE user_id = $1
       RETURNING balance`,
      [userId]
    );

    // mark claimed for this drop window
    await client.query(
      `UPDATE user_coin_rewards
       SET last_claimed_drop_at = $2,
           updated_at = now()
       WHERE user_id = $1`,
      [userId, drop.toISOString()]
    );

    await client.query("COMMIT");
    res.json({ ok: true, claimed: 200, newBalance: up.rows[0]?.balance ?? null });
  } catch (e) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: String(e) });
  } finally {
    client.release();
  }
});

function pointsFromBoxScore(box, playerId) {
  const list =
    box?.PlayerGames ||
    box?.Players ||
    (Array.isArray(box?.HomeTeamPlayers) ? box.HomeTeamPlayers : []).concat(box?.AwayTeamPlayers || []) ||
    [];

  const row = list.find(p =>
    Number(p?.PlayerID) === Number(playerId) ||
    Number(p?.StatsPlayerID) === Number(playerId)
  );

  const pts = row?.Points ?? row?.PointsTotal;
  return pts == null ? null : Number(pts);
}

async function ensureWallet(client, userId) {
  // requires UNIQUE(user_id) on user_wallets.user_id
  await client.query(
    `INSERT INTO user_wallets (user_id, balance, updated_at)
     VALUES ($1, 0, now())
     ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
}

async function settleGame(gameExternalId) {
  const box = await sdioBoxScoreFinal(gameExternalId); // or sdioFinalBoxScore, but it must return JSON

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows: picks } = await client.query(
      `
      SELECT id, user_id, player_external_id, line, over_under, direction
      FROM picks
      WHERE game_external_id = $1
        AND (status IS NULL OR status = 'pending')
      FOR UPDATE
      `,
      [gameExternalId]
    );

    if (picks.length === 0) {
      await client.query("COMMIT");
      return { gameId: gameExternalId, settled: 0, paid: 0 };
    }

    let settled = 0;
    let paid = 0;

    for (const p of picks) {
      const pts = pointsFromFinalBox(box, p.player_external_id); // or your box-score points function
      if (pts == null) continue;

      const sideRaw = (p.over_under || p.direction || "").toString().toLowerCase();
      const side = sideRaw.includes("under") ? "under" : "over";

      const line = Number(p.line);
      const win = side === "over" ? pts > line : pts < line;

      const newStatus = win ? "win" : "loss";

      await client.query(
        `UPDATE picks SET status=$2, result=$3 WHERE id=$1`,
        [p.id, newStatus, String(pts)]
      );

      settled++;

      if (win) {
        await ensureWallet(client, p.user_id);
        await client.query(
          `UPDATE user_wallets SET balance = balance + 200, updated_at = now() WHERE user_id = $1`,
          [p.user_id]
        );
        paid += 200;
      }
    }

    await client.query("COMMIT");
    return { gameId: gameExternalId, settled, paid };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

// ===== SDIO FINAL BOX SCORE (stats) =====
const SD_STATS_BASE = "https://api.sportsdata.io/v3/nba/stats/json";
const SDIO_KEY = process.env.SPORTSDATA_API_KEY || "";

async function sdioBoxScoreFinal(gameId) {
  if (!SDIO_KEY) throw new Error("SPORTSDATA_API_KEY is not set");

  const url = `${SD_STATS_BASE}/BoxScoreFinal/${gameId}`;
  const r = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": SDIO_KEY },
  });

  // If game isn't final yet, SDIO may return non-200 or incomplete
  if (!r.ok) throw new Error(`BoxScoreFinal ${gameId} failed HTTP ${r.status}`);
  return await r.json();
}

function pointsFromFinalBox(box, playerId) {
  const list =
    box?.PlayerGames ||
    box?.Players ||
    (Array.isArray(box?.HomeTeamPlayers) ? box.HomeTeamPlayers : []).concat(box?.AwayTeamPlayers || []) ||
    [];

  const row = (list || []).find(p =>
    Number(p?.PlayerID) === Number(playerId) ||
    Number(p?.StatsPlayerID) === Number(playerId)
  );

  const pts = row?.Points ?? row?.PointsTotal;
  return pts == null ? null : Number(pts);
}

// POST /api/admin/settle-picks-backfill?user_id=...&limit=200
app.post("/api/admin/settle-picks-backfill", async (req, res) => {
  const key = req.header("x-admin-key") || req.query.key || "";
  if (!ADMIN_KEY || key !== ADMIN_KEY) return res.status(403).json({ error: "forbidden" });

  const userId = (req.query.user_id || "").trim() || null;
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit || "200", 10)));

  const client = await pool.connect();
  try {
    // Pull pending picks that have SDIO ids stored
    const { rows: picks } = await client.query(
      `
      SELECT id, user_id, game_external_id, player_external_id, line, over_under, direction, status
      FROM picks
      WHERE (status IS NULL OR status = 'pending')
        AND game_external_id IS NOT NULL
        AND player_external_id IS NOT NULL
        ${userId ? "AND user_id = $1" : ""}
      ORDER BY created_at ASC
      LIMIT ${userId ? "$2" : "$1"}
      `,
      userId ? [userId, limit] : [limit]
    );

    if (!picks.length) return res.json({ ok: true, message: "No pending picks found", updated: 0 });

    // Group by gameId to avoid refetching the same box score repeatedly
    const byGame = new Map();
    for (const p of picks) {
      const gid = Number(p.game_external_id);
      if (!byGame.has(gid)) byGame.set(gid, []);
      byGame.get(gid).push(p);
    }

    let updated = 0;
    let wins = 0;
    let losses = 0;
    let paid = 0;
    const errors = [];

    for (const [gameId, gamePicks] of byGame.entries()) {
      let box;
      try {
        box = await sdioBoxScoreFinal(gameId);
      } catch (e) {
        // If not final yet, skip quietly
        errors.push({ gameId, error: String(e.message || e) });
        continue;
      }

      for (const p of gamePicks) {
        const pts = pointsFromFinalBox(box, p.player_external_id);
        if (pts == null) continue; // still skip if player not found

        const dirRaw = String(p.over_under || p.direction || "").toLowerCase();
        const dir = dirRaw.includes("under") ? "under" : "over";
        const line = Number(p.line);

        const win = dir === "over" ? pts > line : pts < line;
        const newStatus = win ? "win" : "loss";

        // transaction per pick keeps it safe and prevents double-paying
        await client.query("BEGIN");

        // lock the pick row; only settle if still pending
        const lock = await client.query(
          `SELECT status FROM picks WHERE id=$1 FOR UPDATE`,
          [p.id]
        );
        const curr = lock.rows[0]?.status || null;
        if (curr && curr !== "pending") {
          await client.query("ROLLBACK");
          continue;
        }

        await client.query(
          `UPDATE picks
           SET status=$2, result=$3
           WHERE id=$1`,
          [p.id, newStatus, String(pts)]
        );

        if (win) {
          // ensure wallet row exists
          await client.query(
            `INSERT INTO user_wallets (user_id, balance, updated_at)
             VALUES ($1, 0, now())
             ON CONFLICT (user_id) DO NOTHING`,
            [p.user_id]
          );

          await client.query(
            `UPDATE user_wallets
             SET balance = balance + 200,
                 updated_at = now()
             WHERE user_id = $1`,
            [p.user_id]
          );

          wins++;
          paid += 200;
        } else {
          losses++;
        }

        await client.query("COMMIT");
        updated++;
      }
    }

    res.json({ ok: true, updated, wins, losses, paid, errors });
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    res.status(500).json({ ok: false, error: String(e.message || e) });
  } finally {
    client.release();
  }
});


function currentDropUtc() {
  const now = new Date();
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours() < 12 ? 0 : 12,
    0, 0, 0
  ));
}


// GET /api/wallet?user_id=UUID
app.get("/api/wallet", async (req, res) => {
  const user_id = (req.query.user_id || "").trim();
  if (!user_id) return res.status(400).json({ error: "user_id is required" });

  try {
    await pool.query(
      `INSERT INTO user_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [user_id]
    );
    const { rows } = await pool.query(
      `SELECT balance, updated_at FROM user_wallets WHERE user_id = $1`,
      [user_id]
    );
    if (!rows.length) return res.json({ balance: 0, updated_at: null });
    res.json({ balance: rows[0].balance, updated_at: rows[0].updated_at });
  } catch (e) {
    console.error("wallet get error:", e);
    res.status(500).json({ error: e.message || "wallet_failed" });
  }
});

// GET /api/wallet/transactions?user_id=UUID&limit=50
app.get("/api/wallet/transactions", async (req, res) => {
  const user_id = (req.query.user_id || "").trim();
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || "50", 10)));
  if (!user_id) return res.status(400).json({ error: "user_id is required" });

  try {
    const { rows } = await pool.query(
      `SELECT id, amount, reason, meta, created_at
       FROM wallet_transactions
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [user_id, limit]
    );
    res.json(rows);
  } catch (e) {
    console.error("wallet tx error:", e);
    res.status(500).json({ error: e.message || "wallet_tx_failed" });
  }
});

// POST /api/wallet/earn
app.post("/api/wallet/earn", async (req, res) => {
  const { user_id, amount, reason, meta } = req.body || {};
  const amt = asPositiveInt(amount);
  if (!user_id || !amt) return res.status(400).json({ error: "user_id and positive amount are required" });

  try {
    const newBalance = await applyWalletDelta({
      user_id,
      amount: amt,
      reason: reason || "earn_generic",
      meta: meta || {},
    });
    res.json({ ok: true, balance: newBalance });
  } catch (e) {
    console.error("earn error:", e);
    res.status(500).json({ error: e.message || "earn_failed" });
  }
});

// POST /api/wallet/spend
app.post("/api/wallet/spend", async (req, res) => {
  const { user_id, amount, reason, meta } = req.body || {};
  const amt = asPositiveInt(amount);
  if (!user_id || !amt) return res.status(400).json({ error: "user_id and positive amount are required" });

  try {
    const newBalance = await applyWalletDelta({
      user_id,
      amount: -amt,
      reason: reason || "spend_generic",
      meta: meta || {},
    });
    res.json({ ok: true, balance: newBalance });
  } catch (e) {
    if (e?.code === "23514" || e?.code === "23502" || e?.code === "check_violation") {
      return res.status(409).json({ error: "insufficient_funds" });
    }
    if (String(e?.message || "").toLowerCase().includes("insufficient")) {
      return res.status(409).json({ error: "insufficient_funds" });
    }
    console.error("spend error:", e);
    res.status(500).json({ error: e.message || "spend_failed" });
  }
});

// POST /api/wallet/grant (admin)
app.post("/api/wallet/grant", async (req, res) => {
  const key = req.header("x-admin-key") || req.query.key || "";
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }
  const { user_id, amount, reason, meta } = req.body || {};
  const amt = asPositiveInt(amount);
  if (!user_id || !amt) return res.status(400).json({ error: "user_id and positive amount are required" });

  try {
    const newBalance = await applyWalletDelta({
      user_id,
      amount: amt,
      reason: reason || "admin_grant",
      meta: meta || {},
    });
    res.json({ ok: true, balance: newBalance });
  } catch (e) {
    console.error("grant error:", e);
    res.status(500).json({ error: e.message || "grant_failed" });
  }
});

// POST /api/shop/purchase { user_id, pack_type_id }
app.post("/api/shop/purchase", async (req, res) => {
  const { user_id, pack_type_id } = req.body || {};
  if (!user_id || !pack_type_id) {
    return res.status(400).json({ error: "user_id and pack_type_id are required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1) pack info
    const { rows: pt } = await client.query(
      `SELECT id, code, name, COALESCE(price_coins,0) AS price_coins
       FROM pack_types WHERE id = $1`,
      [pack_type_id]
    );
    if (!pt.length) throw new Error("pack_type_not_found");
    const pack = pt[0];

    // 2) ensure wallet exists
    await client.query(
      `INSERT INTO user_wallets (user_id, balance, updated_at)
       VALUES ($1, 0, NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [user_id]
    );

    // 3) Deduct coins using db function
    const debit = await client.query(
      `SELECT new_balance FROM credit_debit_wallet($1::uuid, $2::int, $3::text, $4::jsonb)`,
      [user_id, -pack.price_coins, 'pack_purchase_open', { pack_type: pack.code, pack_type_id: pack.id }]
    );
    const newBalance = Number(debit.rows[0].new_balance);

    // 4) create a SEALED pack record
    const { rows: up } = await client.query(
      `INSERT INTO user_packs (user_id, pack_type_id, granted_at, status, created_at)
       VALUES ($1, $2, NOW(), 'sealed', NOW())
       RETURNING id, status, granted_at, created_at`,
      [user_id, pack.id]
    );

    await client.query("COMMIT");
    res.json({
      ok: true,
      purchase: {
        pack_type_id: pack.id,
        pack_name: pack.name,
        price_coins: pack.price_coins,
        new_balance: newBalance,
      },
      user_pack: up[0],
    });
  } catch (e) {
    await client.query("ROLLBACK");
    const msg = String(e.message || e);
    if (msg === "pack_type_not_found") return res.status(404).json({ error: msg });
    if (msg.includes("insufficient")) return res.status(402).json({ error: "insufficient_funds" });
    console.error("purchase error:", e);
    res.status(500).json({ error: "purchase_failed" });
  } finally {
    client.release();
  }
});

// POST /api/admin/backfill-pick-ids
app.post("/api/admin/backfill-pick-ids", async (req, res) => {
  const key = req.header("x-admin-key") || req.query.key || "";
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }

  try {
    const upGames = await pool.query(`
      WITH matched AS (
        SELECT p.id AS pick_id, g.id AS game_uuid
        FROM picks p
        JOIN games g ON g.external_id = p.game_external_id
        WHERE p.game_id IS NULL AND p.game_external_id IS NOT NULL
      )
      UPDATE picks p
      SET game_id = m.game_uuid
      FROM matched m
      WHERE p.id = m.pick_id
      RETURNING p.id
    `);

    const upPlayers = await pool.query(`
      WITH matched AS (
        SELECT p.id AS pick_id, pl.id AS player_uuid
        FROM picks p
        JOIN players pl ON pl.external_id = p.player_external_id
        WHERE p.player_id IS NULL AND p.player_external_id IS NOT NULL
      )
      UPDATE picks p
      SET player_id = m.player_uuid
      FROM matched m
      WHERE p.id = m.pick_id
      RETURNING p.id
    `);

    res.json({
      ok: true,
      updated_game_ids: upGames.rowCount || 0,
      updated_player_ids: upPlayers.rowCount || 0,
    });
  } catch (e) {
    console.error("backfill error:", e);
    res.status(500).json({ error: e.message || "backfill_failed" });
  }
});

// GET /api/wallet/balance/:user_id  (compat)
app.get("/api/wallet/balance/:user_id", async (req, res) => {
  const userId = req.params.user_id;
  try {
    await pool.query(
      `INSERT INTO user_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    const { rows } = await pool.query(
      `SELECT balance FROM user_wallets WHERE user_id = $1`,
      [userId]
    );
    const bal = rows.length ? Number(rows[0].balance) : 0;
    res.json({ balance: bal });
  } catch (e) {
    res.status(500).json({ error: e.message || "wallet_balance_failed" });
  }
});

// GET /api/packs/types
app.get("/api/packs/types", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, code, name, price_coins, size, cost, created_at
       FROM pack_types
       ORDER BY id ASC`
    );
    res.json(rows);
  } catch (e) {
    console.error("packs/types error:", e);
    res.status(500).json({ error: e.message || "packs_types_failed" });
  }
});

// POST /api/packs/open
app.post("/api/packs/open", async (req, res) => {
  const { user_id, pack_type_code } = req.body || {};
  if (!user_id || !pack_type_code) {
    return res.status(400).json({ error: "user_id and pack_type_code are required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO user_wallets (user_id, balance, updated_at)
       VALUES ($1, 0, NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [user_id]
    );

    const { rows: ptRows } = await client.query(
      `SELECT id, code, name, COALESCE(price_coins, 0) AS price_coins, COALESCE(size, 3) AS size
       FROM pack_types
       WHERE code = $1`,
      [pack_type_code]
    );
    if (!ptRows.length) throw new Error("pack_type_not_found");
    const packType = ptRows[0];

    const { rows: wRows } = await client.query(
      `UPDATE user_wallets
         SET balance = balance - $2,
             updated_at = NOW()
       WHERE user_id = $1 AND balance >= $2
       RETURNING balance`,
      [user_id, packType.price_coins]
    );
    if (!wRows.length) throw new Error("insufficient_funds");
    const newBalance = Number(wRows[0].balance);

    await client.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, meta, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [user_id, -packType.price_coins, 'pack_purchase', JSON.stringify({ pack_type: packType.code })]
    );

    const { rows: upRows } = await client.query(
      `INSERT INTO user_packs (user_id, pack_type_id, granted_at, opened_at, status, created_at)
       VALUES ($1, $2, NOW(), NOW(), 'opened', NOW())
       RETURNING id, granted_at, opened_at, status`,
      [user_id, packType.id]
    );
    const userPackId = upRows[0].id;

    const { rows: pulled } = await client.query(`
      WITH odds AS (
        SELECT rarity, weight
        FROM pack_odds
        WHERE pack_type_id = $1
      ),
      pool AS (
        SELECT c.id, c.name, c.team, c.rarity, c.image_url, c.is_rookie, o.weight
        FROM pack_allowed_cards pac
        JOIN cards c ON c.id = pac.card_id
        JOIN odds o ON o.rarity = c.rarity
        WHERE pac.pack_type_id = $1
      )
      SELECT id, name, team, rarity, image_url, is_rookie
      FROM pool
      ORDER BY random() * (100.0 / weight)
      LIMIT $2
    `, [pack.pack_type_id, pack.size]);
    
    const values = [];
    const params = [];
    let i = 1;
    for (const card of pulled) {
      params.push(user_id, card.id);
      values.push(`($${i++}, $${i++}, NOW())`);
    }
    await client.query(
      `INSERT INTO user_cards (user_id, card_id, obtained_at)
       VALUES ${values.join(", ")}`,
      params
    );

    await client.query("COMMIT");

    res.json({
      ok: true,
      pack: {
        user_pack_id: userPackId,
        type: packType.code,
        size: packType.size,
        opened_at: upRows[0].opened_at,
        status: upRows[0].status
      },
      rewards: pulled,
      balance: newBalance
    });
  } catch (e) {
    await client.query("ROLLBACK");
    const msg = String(e.message || e);
    if (msg === "insufficient_funds")   return res.status(402).json({ error: "insufficient_funds" });
    if (msg === "pack_type_not_found")  return res.status(404).json({ error: "pack_type_not_found" });
    if (msg === "no_allowed_cards_for_pack") return res.status(409).json({ error: "no_allowed_cards_for_pack" });
    console.error("open pack failed:", e);
    res.status(500).json({ error: "open_pack_failed" });
  } finally {
    client.release();
  }
});

// GET /api/user/cards/:user_id
app.get("/api/user/cards/:user_id", async (req, res) => {
  const { user_id } = req.params;
  try {
    const { rows } = await pool.query(`
      SELECT uc.id            AS user_card_id,
             c.id             AS card_id,
             c.name,
             c.team,
             c.rarity,
             c.image_url,
             c.is_rookie,
             uc.obtained_at
      FROM user_cards uc
      JOIN cards c ON c.id = uc.card_id
      WHERE uc.user_id = $1
      ORDER BY uc.obtained_at DESC
    `, [user_id]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message || "user_cards_failed" });
  }
});

// GET /api/user/packs/:user_id
app.get("/api/user/packs/:user_id", async (req, res) => {
  const { user_id } = req.params;
  try {
    const { rows } = await pool.query(`
      SELECT up.id,
             up.user_id,
             up.pack_type_id,
             pt.code,
             pt.name,
             pt.size,
             pt.price_coins,
             up.status,
             up.granted_at,
             up.opened_at
      FROM user_packs up
      JOIN pack_types pt ON pt.id = up.pack_type_id
      WHERE up.user_id = $1
      ORDER BY up.granted_at DESC
    `, [user_id]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message || "user_packs_failed" });
  }
});

/* ================ GAMES ================== */
// GET /api/games?date=YYYY-MM-DD&tz=America/Los_Angeles
app.get("/api/games", async (req, res) => {
  // default date = server *local* date (safer than UTC), but client should pass both date & tz
  const dateParam = (req.query.date || new Date().toLocaleDateString('en-CA')).trim();
  const tz = (req.query.tz || 'UTC').trim(); // fallback to UTC if not provided

  try {
    const { rows } = await pool.query(
      `
      SELECT
        g.id AS game_id,
        to_char(g.game_time AT TIME ZONE $2, 'YYYY-MM-DD') AS game_date_local,
        g.game_time AS start_time_utc,
        ht.abbreviation AS home,
        at.abbreviation AS away,
        g.status
      FROM games g
      JOIN teams ht ON ht.id = g.home_team_id
      JOIN teams at ON at.id = g.away_team_id
      WHERE (g.game_time AT TIME ZONE $2)::date = $1::date
      ORDER BY g.game_time
      `,
      [dateParam, tz]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================ PLAYERS ================ */
app.get("/api/players", async (req, res) => {
  const gameId = (req.query.gameId || "").trim();
  if (!gameId) return res.status(400).json({ error: "gameId is required" });

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(gameId);
  const isInt  = /^[0-9]+$/.test(gameId);

  try {
    const { rows } = await pool.query(
      `
      WITH g AS (
        SELECT id, home_team_id, away_team_id
        FROM games
        WHERE ($1::text <> '' AND $2::boolean AND id = $1::uuid)
        UNION ALL
        SELECT id, home_team_id, away_team_id
        FROM games
        WHERE ($3::boolean AND external_id = $1::int)
        LIMIT 1
      )
      SELECT
        p.id AS player_id,
        (p.first_name || ' ' || p.last_name) AS name,
        p.position,
        p.team_id,
        t.abbreviation AS team
      FROM players p
      JOIN teams t ON t.id = p.team_id
      WHERE p.team_id IN (
        SELECT home_team_id FROM g
        UNION
        SELECT away_team_id FROM g
      )
      ORDER BY t.abbreviation, p.last_name, p.first_name
      `,
      [gameId, isUuid, isInt]
    );

    if (!rows.length && !(isUuid || isInt)) {
      return res.status(400).json({ error: "gameId must be a UUID or numeric external_id" });
    }
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================= PICKS ================= */
const asNumberOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// POST /api/picks
app.post("/api/picks", async (req, res) => {
  const {
    user_id,
    game_id,
    player_id,
    game_external_id,
    player_external_id,
    stat_type,
    over_under,
    line,
    market,
    direction,
    value,
  } = req.body || {};

  const stat = (stat_type || market || "").toLowerCase();
  const dir = String(over_under || direction || "").toLowerCase();

  const numLine = asNumberOrNull(line ?? value);

  // external ids (your DB saves these)
  const gameExt = asNumberOrNull(game_external_id ?? game_id);
  const playerExt = asNumberOrNull(player_external_id ?? player_id);

  if (!user_id || !gameExt || !playerExt || !stat || !dir || numLine === null) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  if (!["over", "under"].includes(dir)) {
    return res.status(400).json({ error: "direction/over_under must be 'over' or 'under'" });
  }

  try {
    const { rows } = await pool.query(
      `
      INSERT INTO picks (
        user_id,
        game_id,
        player_id,
        market,
        value,
        direction,
        stat_type,
        over_under,
        game_external_id,
        player_external_id,
        line
      )
      VALUES (
        $1,
        NULL,
        NULL,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9
      )
      RETURNING id
      `,
      [
        user_id,   // $1
        stat,      // $2 market
        numLine,   // $3 value
        dir,       // $4 direction
        stat,      // $5 stat_type
        dir,       // $6 over_under
        gameExt,   // $7 game_external_id
        playerExt, // $8 player_external_id
        numLine,   // $9 line
      ]
    );

    res.status(201).json({ ok: true, pick_id: rows[0].id });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ error: "Pick already exists for this selection" });
    }
    console.error("picks insert error:", e);
    res.status(500).json({ error: e.message });
  }
});


// GET /api/picks/:user_id
app.get("/api/picks/:user_id", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `
      SELECT
        id                               AS pick_id,
        user_id,
        game_id,
        player_id,
        game_external_id,
        player_external_id,
        COALESCE(stat_type,  '')         AS stat_type,
        COALESCE(over_under, '')         AS over_under,
        COALESCE(line::text, '')         AS line,
        COALESCE(stat_type,  '')         AS market,
        COALESCE(over_under, '')         AS direction,
        COALESCE(line::text, '')         AS value,
        COALESCE(status, '')             AS status,
        COALESCE(result, '')             AS result,
        created_at
      FROM picks
      WHERE user_id = $1
      ORDER BY created_at DESC
      `,
      [req.params.user_id]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message || "query_failed" });
  }
});

async function settleFinishedPicks() {
  console.log("[SETTLE] Checking pending picks...");

  const client = await pool.connect();
  try {
    const { rows: picks } = await client.query(`
      SELECT *
      FROM picks
      WHERE status IS NULL OR status = 'pending'
    `);

    if (!picks.length) {
      console.log("[SETTLE] No pending picks");
      return;
    }

    for (const pick of picks) {
      const gameId   = pick.game_external_id;
      const playerId = pick.player_external_id;

      // Pull final box score
      const resp = await fetch(
        `https://api.sportsdata.io/v3/nba/stats/json/BoxScoreFinal/${gameId}`,
        { headers: { "Ocp-Apim-Subscription-Key": process.env.SPORTSDATA_API_KEY } }
      );

      if (!resp.ok) continue;

      const box = await resp.json();
      if (!box?.Game || box.Game.Status !== "Final") continue;

      // Find player
      const players = [
        ...(box.HomeTeamPlayers || []),
        ...(box.AwayTeamPlayers || [])
      ];

      const pl = players.find(p => Number(p.PlayerID) === Number(playerId));
      if (!pl) continue;

      // Extract stat
      let finalValue = null;
      if (pick.stat_type === "points")   finalValue = pl.Points;
      if (pick.stat_type === "rebounds") finalValue = pl.Rebounds;
      if (pick.stat_type === "assists")  finalValue = pl.Assists;

      if (finalValue === null) continue;

      const won =
        pick.over_under === "over"
          ? finalValue > pick.line
          : finalValue < pick.line;

      const status = won ? "win" : "loss";

      await client.query(
        `UPDATE picks
         SET status = $1,
             result = $1
         WHERE id = $2`,
        [status, pick.id]
      );

      // Credit coins for wins
      if (won) {
        await applyWalletDelta({
          user_id: pick.user_id,
          amount: 200,
          reason: "pick_win",
          meta: {
            pick_id: pick.id,
            game_external_id: gameId,
            player_external_id: playerId
          }
        });
      }

      console.log(`[SETTLE] Pick ${pick.id} → ${status.toUpperCase()}`);
    }
  } catch (e) {
    console.error("[SETTLE] Error:", e);
  } finally {
    client.release();
  }
}
// cron.schedule("*/10 * * * *", settleFinishedPicks);



function gradePick({ actual, dirUpper, lineNum }) {
  if (!Number.isFinite(actual) || !Number.isFinite(lineNum)) return { status: "pending" };

  if (dirUpper === "OVER")  return { status: actual > lineNum ? "win" : "loss" };
  if (dirUpper === "UNDER") return { status: actual < lineNum ? "win" : "loss" };

  return { status: "pending" };
}

async function settleGameFinal(gameId, pool) {
  const gid = Number(gameId);
  if (!Number.isFinite(gid) || gid <= 0) return { gameId, updated: 0, skipped: "bad_game_id" };

  const resp = await sdioFinalBoxScore(gid);
  if (!resp.ok) return { gameId: gid, updated: 0, error: `BoxScoreFinal HTTP ${resp.status}` };

  const box = await resp.json();
  const status = String(box?.Game?.Status || "").toLowerCase();
  if (!status.includes("final")) return { gameId: gid, updated: 0, skipped: "not_final" };

  const playerGames = Array.isArray(box?.PlayerGames) ? box.PlayerGames : [];

  // Pull only pending picks for this game that have player + line + direction + market
  const { rows: picks } = await pool.query(
    `
    SELECT id, player_external_id, market, direction, value
    FROM picks
    WHERE status = 'pending'
      AND game_external_id = $1
      AND player_external_id IS NOT NULL
    `,
    [gid]
  );

  let updated = 0;

  for (const p of picks) {
    const pid = Number(p.player_external_id);
    const pg = playerGames.find(x => Number(x.PlayerID) === pid);
    if (!pg) continue;

    const marketUpper = String(p.market || "").toUpperCase().trim();
    const dirUpper = String(p.direction || "").toUpperCase().trim();
    const lineNum = Number(p.value);

    const actual = statFromPlayerGame(pg, marketUpper);
    const { status: newStatus } = gradePick({ actual, dirUpper, lineNum });

    if (newStatus === "win" || newStatus === "loss") {
      await pool.query(
        `
        UPDATE picks
        SET status = $1,
            actual_value = $2,
            settled_at = NOW()
        WHERE id = $3
        `,
        [newStatus, actual, p.id]
      );
      updated++;
    }
  }

  return { gameId: gid, updated };
}

/* =============== CARDS (NEW) =============== */

// GET /api/cards
app.get("/api/cards", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, team, rarity, image_url, is_rookie, created_at FROM cards ORDER BY name ASC"
    );
    res.json(rows);
  } catch (e) {
    if (e && e.code === "42P01") {
      return res.json([]);
    }
    console.error("cards list error:", e);
    res.status(500).json({ error: e.message || "cards_failed" });
  }
});

// GET /api/cards/search?q=...
app.get("/api/cards/search", async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.json([]);
  try {
    const { rows } = await pool.query(
      `
      SELECT id, name, team, rarity, image_url, is_rookie, created_at
      FROM cards
      WHERE name ILIKE $1 OR team ILIKE $1
      ORDER BY name ASC
      `,
      [`%${q}%`]
    );
    res.json(rows);
  } catch (e) {
    if (e && e.code === "42P01") return res.json([]);
    console.error("cards search error:", e);
    res.status(500).json({ error: e.message || "cards_search_failed" });
  }
});

/* ================= AUTH ================== */
app.post("/api/register", async (req, res) => {
  const { email, password, display_name, username } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const name = display_name || username || null;

  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `
      INSERT INTO users (email, password_hash, display_name)
      VALUES ($1,$2,$3)
      RETURNING id, email, display_name, created_at
      `,
      [email, hash, name]
    );
    res.json({
      ok: true,
      user_id: rows[0].id,
      email: rows[0].email,
      display_name: rows[0].display_name,
      created_at: rows[0].created_at,
    });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ error: "Email already exists" });
    }
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/login", async (req, res) => {
  const { email, username, password } = req.body || {};
  if ((!email && !username) || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const field = email ? "email" : "display_name";
  const value = email || username;

  try {
    const { rows } = await pool.query(
      `SELECT id, email, display_name, password_hash FROM users WHERE ${field} = $1`,
      [value]
    );
    if (!rows.length) return res.status(401).json({ error: "Invalid credentials" });

    const ok = await bcrypt.compare(password, rows[0].password_hash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials" });

    res.json({
      ok: true,
      user: {
        id: rows[0].id,
        email: rows[0].email,
        display_name: rows[0].display_name,
      },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/packs/open-sealed { user_id, user_pack_id }
app.post("/api/packs/open-sealed", async (req, res) => {
  const { user_id, user_pack_id } = req.body || {};
  if (!user_id || !user_pack_id) return res.status(400).json({ error: "user_id and user_pack_id are required" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows: upRows } = await client.query(`
      SELECT up.id, up.status, up.pack_type_id, pt.size
      FROM user_packs up
      JOIN pack_types pt ON pt.id = up.pack_type_id
      WHERE up.id = $1 AND up.user_id = $2
      FOR UPDATE
    `, [user_pack_id, user_id]);

    if (!upRows.length) throw new Error("pack_not_found");
    const pack = upRows[0];
    if (pack.status !== 'sealed') throw new Error("already_opened");

    const { rows: pulled } = await client.query(`
      SELECT c.id, c.name, c.team, c.rarity, c.image_url, c.is_rookie
      FROM pack_allowed_cards pac
      JOIN cards c ON c.id = pac.card_id
      WHERE pac.pack_type_id = $1
      ORDER BY random()
      LIMIT $2
    `, [pack.pack_type_id, pack.size]);

    if (!pulled.length) throw new Error("no_allowed_cards_for_pack");

    const vals = [];
    const params = [];
    let i = 1;
    for (const card of pulled) {
      params.push(user_id, card.id);
      vals.push(`($${i++}, $${i++}, NOW())`);
    }
    await client.query(`
      INSERT INTO user_cards (user_id, card_id, obtained_at)
      VALUES ${vals.join(",")}
    `, params);

    await client.query(`
      UPDATE user_packs
      SET status='opened', opened_at=NOW()
      WHERE id = $1
    `, [user_pack_id]);

    await client.query("COMMIT");
    res.json({ ok: true, rewards: pulled, user_pack_id });
  } catch (e) {
    await client.query("ROLLBACK");
    const m = String(e.message || e);
    if (m === "pack_not_found") return res.status(404).json({ error: m });
    if (m === "already_opened") return res.status(409).json({ error: m });
    if (m === "no_allowed_cards_for_pack") return res.status(409).json({ error: m });
    console.error("open-sealed error:", e);
    res.status(500).json({ error: "open_sealed_failed" });
  } finally {
    client.release();
  }
});

// ============== AUTO PACKS (every 12 hours + manual trigger) ==============

async function runAutoPacks() {
  console.log("[AUTO PACKS] Checking users for base pack rewards...");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1️⃣ Ensure all users exist in tracker
    await client.query(`
      INSERT INTO user_pack_rewards (user_id)
      SELECT id FROM users
      ON CONFLICT (user_id) DO NOTHING;
    `);

    // 2️⃣ Find users with <4 sealed base packs & last reward >12h ago
    const { rows: eligible } = await client.query(`
      SELECT u.id AS user_id
      FROM users u
      JOIN user_pack_rewards upr ON upr.user_id = u.id
      LEFT JOIN user_packs up ON up.user_id = u.id AND up.status = 'sealed'
      LEFT JOIN pack_types pt ON pt.id = up.pack_type_id
      WHERE pt.code = 'base' OR pt.code IS NULL
      GROUP BY u.id, upr.last_granted_at
      HAVING COUNT(up.id) < 4
         AND (NOW() - upr.last_granted_at) > INTERVAL '12 hours';
    `);

    if (!eligible.length) {
      console.log("[AUTO PACKS] No users eligible at this time.");
      await client.query("ROLLBACK");
      client.release();
      return;
    }

    console.log(`[AUTO PACKS] Granting 2 base packs to ${eligible.length} users...`);

    // Get base pack type ID
    const { rows: basePackRows } = await client.query(
      `SELECT id FROM pack_types WHERE code = 'base' LIMIT 1`
    );
    if (!basePackRows.length) throw new Error("base_pack_type_missing");
    const basePackId = basePackRows[0].id;

    // 3️⃣ Grant packs
    for (const u of eligible) {
      await client.query(
        `INSERT INTO user_packs (user_id, pack_type_id, granted_at, status, created_at)
         VALUES ($1, $2, NOW(), 'sealed', NOW()), ($1, $2, NOW(), 'sealed', NOW());`,
        [u.user_id, basePackId]
      );

      await client.query(
        `UPDATE user_pack_rewards SET last_granted_at = NOW() WHERE user_id = $1;`,
        [u.user_id]
      );
    }

    await client.query("COMMIT");
    console.log("[AUTO PACKS] ✅ Done giving base packs!");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[AUTO PACKS] Error:", err.message);
  } finally {
    client.release();
  }
}

// Schedule it to run every 12 hours automatically
cron.schedule("0 */12 * * *", runAutoPacks);


// ================== ADMIN: manual auto-pack run ==================
app.post("/api/admin/run-auto-packs", async (req, res) => {
  const key = req.header("x-admin-key") || req.query.key || "";
  if (!ADMIN_KEY || key !== ADMIN_KEY) return res.status(403).json({ error: "forbidden" });

  try {
    console.log("[ADMIN] Manual trigger: auto packs now");
    await runAutoPacks(); // function defined below
    res.json({ ok: true, message: "Auto pack job executed manually." });
  } catch (e) {
    console.error("Manual auto pack error:", e);
    res.status(500).json({ error: e.message });
  }
});


/* ================ START ================== */
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API running on port ${PORT} (${process.env.NODE_ENV || "dev"})`);
});
