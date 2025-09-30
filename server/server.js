// server/server.js
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

const app = express();

/* ================= CORS ================= */
app.use(
  cors({
    // tighten later to your domains
    origin: "*",
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.options("*", cors());
app.use(express.json());

/* ================ POSTGRES ================ */
const pool = new Pool({
  connectionString: process.env.DATABASE_URL, // e.g. postgres://user:pass@host:5432/playmaker?sslmode=require
  ssl: { rejectUnauthorized: false }, // required on Azure PG
});

// optional: simple connection test on boot
pool
  .query("SELECT 1")
  .then(() => console.log("✅ Connected to Postgres"))
  .catch((e) => {
    console.error("❌ Postgres connection failed:", e.message);
  });

/* ================ HEALTH ================= */
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: "db_unreachable" });
  }
});

/* ================ GAMES ================== */
// GET /api/games?date=YYYY-MM-DD
app.get("/api/games", async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  try {
    const { rows } = await pool.query(
      `
      SELECT g.game_id,
             to_char(g.game_date, 'YYYY-MM-DD') AS game_date,
             g.start_time,
             ht.abbrev AS home,
             at.abbrev AS away,
             g.status
      FROM games g
      JOIN teams ht ON ht.team_id = g.home_team
      JOIN teams at ON at.team_id = g.away_team
      WHERE g.game_date = $1::date
      ORDER BY g.start_time
      `,
      [date]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================ PLAYERS ================ */
// GET /api/players?gameId=XYZ
app.get("/api/players", async (req, res) => {
  const gameId = req.query.gameId;
  if (!gameId) return res.status(400).json({ error: "gameId is required" });
  try {
    const { rows } = await pool.query(
      `
      SELECT p.player_id, p.name, p.position, p.team_id, t.abbrev AS team
      FROM players p
      JOIN teams t ON t.team_id = p.team_id
      JOIN games g ON p.team_id IN (g.home_team, g.away_team)
      WHERE g.game_id = $1
      ORDER BY t.abbrev, p.name
      `,
      [gameId]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================= PICKS ================= */
// POST /api/picks { user_id, game_id, player_id, stat_type, line, over_under }
app.post("/api/picks", async (req, res) => {
  const { user_id, game_id, player_id, stat_type, line, over_under } = req.body || {};
  if (!user_id || !game_id || !player_id || !stat_type || !over_under) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const n = Number(line);
  if (!Number.isFinite(n)) return res.status(400).json({ error: "Invalid line value" });

  try {
    const { rows } = await pool.query(
      `
      INSERT INTO picks (user_id, game_id, player_id, stat_type, line, over_under)
      VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id
      `,
      [user_id, game_id, player_id, stat_type, n, over_under]
    );
    res.status(201).json({ ok: true, pick_id: rows[0].id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/picks/:user_id
app.get("/api/picks/:user_id", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `
      SELECT id AS pick_id, user_id, game_id, player_id, stat_type, line, over_under, created_at
      FROM picks
      WHERE user_id = $1
      ORDER BY created_at DESC
      `,
      [req.params.user_id]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================= AUTH ================== */
// POST /api/register { username, email, password }
app.post("/api/register", async (req, res) => {
  const { username, email, password } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `
      INSERT INTO users (username, email, password_hash)
      VALUES ($1,$2,$3)
      RETURNING id, username, email, created_at
      `,
      [username, email, hash]
    );
    res.json({ ok: true, user_id: rows[0].id, username: rows[0].username, email: rows[0].email });
  } catch (e) {
    // unique violation code in Postgres
    if (e.code === "23505") {
      return res.status(409).json({ error: "Username or email already exists" });
    }
    res.status(500).json({ error: e.message });
  }
});

// POST /api/login { username? email?, password }
app.post("/api/login", async (req, res) => {
  const { username, email, password } = req.body || {};
  if ((!username && !email) || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const field = username ? "username" : "email";
  try {
    const { rows } = await pool.query(
      `SELECT id, username, email, password_hash FROM users WHERE ${field} = $1`,
      [username || email]
    );
    if (!rows.length) return res.status(401).json({ error: "Invalid username/email or password" });

    const ok = await bcrypt.compare(password, rows[0].password_hash);
    if (!ok) return res.status(401).json({ error: "Invalid username/email or password" });

    res.json({ ok: true, user_id: rows[0].id, username: rows[0].username, email: rows[0].email });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ================ START ================== */
const PORT = process.env.PORT || 5175;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API listening on http://localhost:${PORT}`);
});
