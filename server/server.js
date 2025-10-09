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

/* ================ HEALTH ================= */
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false, error: "db_unreachable" });
  }
});

/* ============== ADMIN (1A) ============== */
// Set this in Azure App Service > Configuration > Application settings
const ADMIN_KEY = process.env.ADMIN_KEY || "";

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

/* ================ START ================== */
const PORT = process.env.PORT || 5175;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API listening on http://localhost:${PORT}`);
});