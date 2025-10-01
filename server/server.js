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

// GET /api/picks/:user_id
app.get("/api/picks/:user_id", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `
      SELECT
        p.id                                             AS pick_id,
        p.user_id,
        p.game_id,
        p.player_id,
        p.game_external_id,
        p.player_external_id,

        -- normalize names your UI already uses
        COALESCE(p.stat_type,  p.market)                 AS stat_type,
        COALESCE(p.over_under, p.direction)              AS over_under,
        COALESCE(p.line,       p.value)::text            AS line,

        p.created_at,

        -- player & team (works with UUID or external_id paths)
        COALESCE(pl.first_name || ' ' || pl.last_name, '') AS player,
        COALESCE(t.abbreviation, '')                       AS team,

        -- optional: game date to group cards
        to_char(g.game_time::date, 'YYYY-MM-DD')         AS game_date
      FROM picks p
      LEFT JOIN players pl
        ON pl.id = p.player_id
        OR (pl.external_id = p.player_external_id)
      LEFT JOIN teams t
        ON t.id = pl.team_id
      LEFT JOIN games g
        ON g.id = p.game_id
        OR (g.external_id = p.game_external_id)
      WHERE p.user_id = $1
      ORDER BY p.created_at DESC
      `,
      [req.params.user_id]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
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