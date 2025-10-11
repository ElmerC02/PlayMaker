// server/server.js
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

const app = express();

/* ================ CORS (fixed) ================ */
const ALLOWED_ORIGINS = new Set([
  "https://proxy.eocyber.net",
  "https://api.eocyber.net",
]);

app.use(
  cors({
    origin(origin, cb) {
      // Allow server-to-server (no Origin) and allowed browser origins
      if (!origin) return cb(null, true);
      if (ALLOWED_ORIGINS.has(origin)) return cb(null, true);
      return cb(new Error("CORS: origin not allowed"), false);
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: false, // set true only if you use cookies/HTTP auth
  })
);

// Preflight (let cors handle headers)
app.options("*", cors());

// Parse JSON + forms
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/* ================ POSTGRES ================ */
const pool = new Pool({
  connectionString: process.env.DATABASE_URL, // e.g. postgres://user:pass@host:5432/playmaker?sslmode=require
  ssl: { rejectUnauthorized: false }, // Azure PG
});

// optional: connection test on boot
pool
  .query("SELECT 1")
  .then(() => console.log("✅ Connected to Postgres"))
  .catch((e) => console.error("❌ Postgres connection failed:", e.message));

/* ============== ADMIN (1A) ============== */
// Set this in Azure App Service > Configuration > Application settings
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
/**
 * Endpoints:
 *  - GET  /api/wallet?user_id=...                  -> { balance }
 *  - GET  /api/wallet/transactions?user_id=...     -> [{...}]
 *  - POST /api/wallet/earn                         -> credit (+)
 *  - POST /api/wallet/spend                        -> debit  (-) with insufficient-funds protection
 *  - POST /api/wallet/grant (admin)                -> credit (+) with x-admin-key
 *
 * All amounts are integers (coins). Use positive numbers on earn/grant/spend (spend will be negated on server).
 */

// Normalize/validate an integer > 0
const asPositiveInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Call the SQL function credit_debit_wallet once
async function applyWalletDelta({ user_id, amount, reason, meta = {} }) {
  // amount can be positive (credit) or negative (debit)
  const sql = `SELECT new_balance FROM credit_debit_wallet($1::uuid, $2::int, $3::text, $4::jsonb)`;
  const { rows } = await pool.query(sql, [user_id, amount, reason || "misc", meta]);
  return rows[0]?.new_balance ?? null;
}

// GET /api/wallet?user_id=UUID
app.get("/api/wallet", async (req, res) => {
  const user_id = (req.query.user_id || "").trim();
  if (!user_id) return res.status(400).json({ error: "user_id is required" });

  try {
    // Ensure wallet row exists even if new user (same pattern as DB function does)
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

// POST /api/wallet/earn  { user_id, amount, reason?, meta? }  -> credit (+)
app.post("/api/wallet/earn", async (req, res) => {
  const { user_id, amount, reason, meta } = req.body || {};
  const amt = asPositiveInt(amount);
  if (!user_id || !amt) return res.status(400).json({ error: "user_id and positive amount are required" });

  try {
    const newBalance = await applyWalletDelta({
      user_id,
      amount: amt, // credit
      reason: reason || "earn_generic",
      meta: meta || {},
    });
    res.json({ ok: true, balance: newBalance });
  } catch (e) {
    console.error("earn error:", e);
    res.status(500).json({ error: e.message || "earn_failed" });
  }
});

// POST /api/wallet/spend { user_id, amount, reason?, meta? }  -> debit (-)
app.post("/api/wallet/spend", async (req, res) => {
  const { user_id, amount, reason, meta } = req.body || {};
  const amt = asPositiveInt(amount);
  if (!user_id || !amt) return res.status(400).json({ error: "user_id and positive amount are required" });

  try {
    const newBalance = await applyWalletDelta({
      user_id,
      amount: -amt, // debit
      reason: reason || "spend_generic",
      meta: meta || {},
    });
    res.json({ ok: true, balance: newBalance });
  } catch (e) {
    // If DB function threw insufficient funds (check_violation), surface a 409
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

// POST /api/wallet/grant (admin) { user_id, amount, reason?, meta? } -> credit (+)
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
      amount: amt, // credit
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

    // 1) pack info (use price_coins for coins-based shop)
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

        // Deduct coins using the same DB function
        // Deduct coins using the same DB function
    const debit = await client.query(
      `SELECT new_balance FROM credit_debit_wallet($1::uuid, $2::int, $3::text, $4::jsonb)`,
      [user_id, -pack.price_coins, 'pack_purchase_open', { pack_type: pack.code, pack_type_id: pack.id }]
    );
    const newBalance = Number(debit.rows[0].new_balance);


// (No manual UPDATE to user_wallets and no extra insert into wallet_transactions needed;
 // the DB function already updates user_wallets and logs wallet_transactions with meta.)


    // 4) create a SEALED pack record (you can open later via /api/packs/open-sealed if you add it)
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
// Fills picks.game_id and picks.player_id (UUIDs) where NULL by matching external_id
app.post("/api/admin/backfill-pick-ids", async (req, res) => {
  const key = req.header("x-admin-key") || req.query.key || "";
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }

  try {
    // Backfill game_id from game_external_id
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

    // Backfill player_id from player_external_id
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

// POST /api/packs/open  { user_id, pack_type_code: "BASE" }
app.post("/api/packs/open", async (req, res) => {
  const { user_id, pack_type_code } = req.body || {};
  if (!user_id || !pack_type_code) {
    return res.status(400).json({ error: "user_id and pack_type_code are required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 0) Upsert a wallet row so users always have one
    await client.query(
      `INSERT INTO user_wallets (user_id, balance, updated_at)
       VALUES ($1, 0, NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [user_id]
    );

    // 1) Load pack type
    const { rows: ptRows } = await client.query(
      `SELECT id, code, name, COALESCE(price_coins, 0) AS price_coins, COALESCE(size, 3) AS size
       FROM pack_types
       WHERE code = $1`,
      [pack_type_code]
    );
    if (!ptRows.length) throw new Error("pack_type_not_found");
    const packType = ptRows[0];

    // 2) Deduct coins atomically
    const { rows: wRows } = await client.query(
      `UPDATE user_wallets
         SET balance = balance - $2,
             updated_at = NOW()
       WHERE user_id = $1
         AND balance >= $2
       RETURNING balance`,
      [user_id, packType.price_coins]
    );
    if (!wRows.length) throw new Error("insufficient_funds");
    const newBalance = Number(wRows[0].balance);

    // 3) Record wallet transaction (negative amount)
    await client.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, meta, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [user_id, -packType.price_coins, 'pack_purchase', JSON.stringify({ pack_type: packType.code })]
    );

    // 4) Create the user_packs row (opened immediately)
    const { rows: upRows } = await client.query(
      `INSERT INTO user_packs (user_id, pack_type_id, granted_at, opened_at, status, created_at)
       VALUES ($1, $2, NOW(), NOW(), 'opened', NOW())
       RETURNING id, granted_at, opened_at, status`,
      [user_id, packType.id]
    );
    const userPackId = upRows[0].id;

    // 5) Sample N random cards that are allowed for this pack
    const { rows: pulled } = await client.query(
      `SELECT c.id, c.name, c.team, c.rarity, c.image_url, c.is_rookie
         FROM pack_allowed_cards pac
         JOIN cards c ON c.id = pac.card_id
        WHERE pac.pack_type_id = $1
        ORDER BY random()
        LIMIT $2`,
      [packType.id, packType.size]
    );
    if (!pulled.length) throw new Error("no_allowed_cards_for_pack");

    // 6) Insert into user_cards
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

// GET /api/user/cards/:user_id  -> the user's collection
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

// GET /api/user/packs/:user_id -> sealed/opened packs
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
// GET /api/games?date=YYYY-MM-DD
// Schema: games(id, external_id, home_team_id, away_team_id, game_time, status)
//         teams(id, name, abbreviation)
app.get("/api/games", async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  try {
    const { rows } = await pool.query(
      `
      SELECT
        g.id AS game_id,
        to_char(g.game_time, 'YYYY-MM-DD') AS game_date,
        g.game_time AS start_time,
        ht.abbreviation AS home,
        at.abbreviation AS away,
        g.status
      FROM games g
      JOIN teams ht ON ht.id = g.home_team_id
      JOIN teams at ON at.id = g.away_team_id
      WHERE g.game_time::date = $1::date
      ORDER BY g.game_time
      `,
      [date]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================ PLAYERS ================ */
// GET /api/players?gameId=<UUID or external numeric id>
app.get("/api/players", async (req, res) => {
  const gameId = (req.query.gameId || "").trim();
  if (!gameId) return res.status(400).json({ error: "gameId is required" });

  // Quick UUID check
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(gameId);
  const isInt  = /^[0-9]+$/.test(gameId);

  try {
    const { rows } = await pool.query(
      `
      WITH g AS (
        -- prefer UUID id match
        SELECT id, home_team_id, away_team_id
        FROM games
        WHERE ($1::text <> '' AND $2::boolean AND id = $1::uuid)
        UNION ALL
        -- else fall back to external_id match (numeric)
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

    // If no game match, be explicit
    if (!rows.length && !(isUuid || isInt)) {
      return res.status(400).json({ error: "gameId must be a UUID or numeric external_id" });
    }
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================= PICKS ================= */
/**
 * We store EXTERNAL numeric ids now, leaving UUIDs NULL.
 * This avoids UUID resolution and the “invalid input syntax for type uuid” error.
 */
const asNumberOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// POST /api/picks  (stores external ids; line optional; supports both payload shapes)
app.post("/api/picks", async (req, res) => {
  const {
    user_id,

    // ids from client (can be either numeric in game_id/player_id or explicit *_external_id)
    game_id,
    player_id,
    game_external_id,
    player_external_id,

    // old shape
    stat_type,
    over_under,
    line,

    // new shape
    market,
    direction,
    value,
  } = req.body || {};

  // Normalize pick fields
  const stat = stat_type || market;
  const dir  = String(over_under || direction || "").toLowerCase();
  const numLine = asNumberOrNull(line ?? value);

  // Decide which external ids to store (prefer explicit externals; else numeric from game_id/player_id)
  const gameExt   = asNumberOrNull(game_external_id ?? game_id);
  const playerExt = asNumberOrNull(player_external_id ?? player_id);

  // Required: user + external ids + stat + direction
  if (!user_id || !gameExt || !playerExt || !stat || !dir) {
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
        -- keep internal UUIDs NULL for now
        game_id, player_id,
        -- persist EXTERNAL numeric ids
        game_external_id, player_external_id,
        -- write both naming styles for compatibility
        market, direction, value,
        stat_type, over_under, line
      )
      VALUES ($1, NULL, NULL, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id
      `,
      [
        user_id,
        gameExt,
        playerExt,
        stat, dir, numLine, // market/direction/value
        stat, dir, numLine, // stat_type/over_under/line (compat)
      ]
    );

    res.status(201).json({ ok: true, pick_id: rows[0].id });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ error: "Pick already exists for this selection" });
    }
    res.status(500).json({ error: e.message });
  }
});

// GET /api/picks/:user_id — null-safe, with aliases for old UI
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

        -- canonical columns (null-safe)
        COALESCE(stat_type,  '')         AS stat_type,
        COALESCE(over_under, '')         AS over_under,
        COALESCE(line::text, '')         AS line,

        -- aliases for older UI (null-safe)
        COALESCE(stat_type,  '')         AS market,
        COALESCE(over_under, '')         AS direction,
        COALESCE(line::text, '')         AS value,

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

/* =============== CARDS (NEW) =============== */
/**
 * Minimal, safe Cards API to power your Locker & Pack UI.
 * - Returns [] if the 'cards' table doesn't exist yet (no hard crash).
 * - Add the table when you’re ready:
 *   CREATE TABLE cards (
 *     id SERIAL PRIMARY KEY,
 *     name TEXT NOT NULL,
 *     team TEXT,
 *     rarity TEXT DEFAULT 'common',
 *     image_url TEXT,
 *     is_rookie BOOLEAN DEFAULT FALSE,
 *     created_at TIMESTAMP DEFAULT NOW()
 *   );
 */

// GET /api/cards
app.get("/api/cards", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, team, rarity, image_url, is_rookie, created_at FROM cards ORDER BY name ASC"
    );
    res.json(rows);
  } catch (e) {
    // If table doesn't exist yet, return [] so the UI can still render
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
// POST /api/register { email, password, display_name }  (also accepts {username,email,password})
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

// POST /api/login { email, password }  (also accepts {username,password})
app.post("/api/login", async (req, res) => {
  const { email, username, password } = req.body || {};
  if ((!email && !username) || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const field = email ? "email" : "display_name"; // support legacy "username" via display_name
  const value = email || username;

  try {
    const { rows } = await pool.query(
      `SELECT id, email, display_name, password_hash FROM users WHERE ${field} = $1`,
      [value]
    );
    if (!rows.length) return res.status(401).json({ error: "Invalid credentials" });

    const ok = await bcrypt.compare(password, rows[0].password_hash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials" });

    // (No JWT yet) — return basic user info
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

    // 1) verify ownership & sealed status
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

    // 2) pull cards allowed for this pack
    const { rows: pulled } = await client.query(`
      SELECT c.id, c.name, c.team, c.rarity, c.image_url, c.is_rookie
      FROM pack_allowed_cards pac
      JOIN cards c ON c.id = pac.card_id
      WHERE pac.pack_type_id = $1
      ORDER BY random()
      LIMIT $2
    `, [pack.pack_type_id, pack.size]);

    if (!pulled.length) throw new Error("no_allowed_cards_for_pack");

    // 3) give cards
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

    // 4) mark opened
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


/* ================ START ================== */
const PORT = process.env.PORT || 5175;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API listening on http://localhost:${PORT}`);
});