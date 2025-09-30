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
// helper to detect UUIDs
const looksUUID = (s) =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);

// Resolve a game/player UUID from possible inputs (UUID or external numeric id)
async function resolveIds({ game_id, player_id, game_external_id, player_external_id }) {
  let gameUUID = null;
  let playerUUID = null;

  // Game: if looks like UUID, use it; else if numeric/parsable, resolve via external_id
  if (looksUUID(game_id)) {
    gameUUID = game_id;
  } else if (Number.isFinite(Number(game_external_id ?? game_id))) {
    const { rows } = await pool.query(
      "SELECT id FROM games WHERE external_id = $1::bigint LIMIT 1",
      [Number(game_external_id ?? game_id)]
    );
    if (rows.length) gameUUID = rows[0].id;
  }

  // Player: if looks like UUID, use it; else if numeric/parsable, resolve via external_id
  if (looksUUID(player_id)) {
    playerUUID = player_id;
  } else if (Number.isFinite(Number(player_external_id ?? player_id))) {
    const { rows } = await pool.query(
      "SELECT id FROM players WHERE external_id = $1::bigint LIMIT 1",
      [Number(player_external_id ?? player_id)]
    );
    if (rows.length) playerUUID = rows[0].id;
  }

  return { gameUUID, playerUUID };
}

// POST /api/picks
// Accepts either:
//   - internal UUIDs: { game_id, player_id }
//   - or external numerics: { game_external_id, player_external_id }  (also tolerates game_id/player_id numeric)
// Also tolerates both payload shapes for pick fields:
//   - { stat_type, over_under, line }  OR  { market, direction, value }
// Line is optional (nullable).
app.post("/api/picks", async (req, res) => {
  const {
    user_id,

    // ids (may be UUIDs or numerics depending on caller)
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

    // optional denormalized
    player_name,
    team_abbrev,
  } = req.body || {};

  // Normalize pick fields
  const stat = stat_type || market;
  const dir  = String(over_under || direction || "").toLowerCase();

  // Make "line" optional; use numeric if provided under either name
  const numFrom = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const lineNum = numFrom(line) ?? numFrom(value);

  if (!user_id) {
    return res.status(400).json({ error: "Missing required fields: user_id" });
  }
  if (!stat) {
    return res.status(400).json({ error: "Missing required fields: stat_type/market" });
  }
  if (!["over", "under"].includes(dir)) {
    return res.status(400).json({ error: "direction/over_under must be 'over' or 'under'" });
  }

  // Resolve game/player UUIDs from whatever was sent
  let gameUUID, playerUUID;
  try {
    ({ gameUUID, playerUUID } = await resolveIds({
      game_id,
      player_id,
      game_external_id,
      player_external_id,
    }));
  } catch (e) {
    return res.status(500).json({ error: "Failed to resolve ids" });
  }

  if (!gameUUID || !playerUUID) {
    return res.status(400).json({
      error:
        "Could not resolve game_id/player_id. Ensure the game and player exist in DB (match external_id).",
    });
  }

  try {
    // Insert using your existing columns. We store both shapes for compatibility if columns exist.
    // Adjust the column list to match your current table (these columns were present in your version).
    const { rows } = await pool.query(
      `
      INSERT INTO picks (
        user_id,
        game_id, player_id,
        market, value, direction,
        stat_type, over_under, line,
        player_name, team_abbrev
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      RETURNING id
      `,
      [
        user_id,
        gameUUID,
        playerUUID,
        stat,                          // market
        lineNum,                       // value (nullable)
        dir,                           // direction
        stat,                          // stat_type (compat)
        dir,                           // over_under (compat)
        lineNum,                       // line (compat, nullable)
        player_name || null,
        team_abbrev || null,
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
        p.id AS pick_id,
        p.user_id,
        p.game_id,
        p.player_id,
        p.market,
        p.value,
        p.direction,
        p.created_at,
        (pl.first_name || ' ' || pl.last_name) AS player_full_name
      FROM picks p
      LEFT JOIN players pl ON pl.id = p.player_id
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
      // token: "...", // add JWT later if needed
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