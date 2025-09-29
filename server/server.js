// server/server.js
const express = require("express");
const cors = require("cors");
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");

const app = express();

// ===== CORS =====
app.use(
  cors({
    origin: "*", // tighten later if you want
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.options("*", cors());
app.use(express.json());

// ===== SQLITE: use Azure's persistent, writable folder =====
const dataDir = "/home/site/data"; // persisted on Azure App Service Linux
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = path.join(dataDir, "playmaker.db");

// If you shipped a seed DB in the repo (optional), copy it once
const seedPath = path.resolve(__dirname, "../db/playmaker.db");
if (fs.existsSync(seedPath) && !fs.existsSync(dbPath)) {
  fs.copyFileSync(seedPath, dbPath);
}

const db = new sqlite3.Database(
  dbPath,
  sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE,
  (err) => {
    if (err) {
      console.error("SQLite open error:", err);
    } else {
      console.log("SQLite DB ready at", dbPath);
    }
  }
);

// Create tables if DB is new (idempotent)
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    email TEXT UNIQUE,
    password_hash TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS picks (
    pick_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    stat_type TEXT NOT NULL,
    line REAL NOT NULL,
    over_under TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS teams (
    team_id INTEGER PRIMARY KEY,
    abbrev TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS games (
    game_id TEXT PRIMARY KEY,
    game_date TEXT,
    start_time TEXT,
    home_team INTEGER,
    away_team INTEGER,
    status TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS players (
    player_id TEXT PRIMARY KEY,
    name TEXT,
    position TEXT,
    team_id INTEGER
  )`);
});

// ===== HEALTH =====
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

// ===== GAMES =====
app.get("/api/games", (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  db.all(
    `
    SELECT g.game_id, g.game_date, g.start_time,
           ht.abbrev AS home, at.abbrev AS away, g.status
    FROM games g
    JOIN teams ht ON ht.team_id = g.home_team
    JOIN teams at ON at.team_id = g.away_team
    WHERE g.game_date = ?
    ORDER BY g.start_time
  `,
    [date],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

// ===== PLAYERS =====
app.get("/api/players", (req, res) => {
  const gameId = req.query.gameId;
  if (!gameId) return res.status(400).json({ error: "gameId is required" });

  const sql = `
    SELECT p.player_id, p.name, p.position, p.team_id, t.abbrev AS team
    FROM players p
    JOIN teams t ON t.team_id = p.team_id
    JOIN games g ON p.team_id IN (g.home_team, g.away_team)
    WHERE g.game_id = ?
    ORDER BY t.abbrev, p.name
  `;
  db.all(sql, [gameId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// ===== PICKS =====
app.post("/api/picks", (req, res) => {
  const { user_id, game_id, player_id, stat_type, line, over_under } = req.body || {};
  if (!user_id || !game_id || !player_id || !stat_type || !over_under) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const n = Number(line);
  if (!Number.isFinite(n)) {
    return res.status(400).json({ error: "Invalid line value" });
  }

  const sql = `
    INSERT OR REPLACE INTO picks (user_id, game_id, player_id, stat_type, line, over_under)
    VALUES (?, ?, ?, ?, ?, ?)
  `;

  db.run(sql, [user_id, game_id, player_id, stat_type, n, over_under], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ ok: true, pick_id: this.lastID });
  });
});

app.get("/api/picks/:user_id", (req, res) => {
  const { user_id } = req.params;
  const sql = `
    SELECT pick_id, user_id, game_id, player_id, stat_type, line, over_under, created_at
    FROM picks
    WHERE user_id = ?
    ORDER BY created_at DESC
  `;
  db.all(sql, [user_id], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// ===== AUTH =====
app.post("/api/register", async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  try {
    const hash = await bcrypt.hash(password, 10);
    const sql = "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)";
    db.run(sql, [username, email, hash], function (err) {
      if (err) {
        if (String(err).includes("UNIQUE")) {
          return res.status(409).json({ error: "Username or email already exists" });
        }
        return res.status(500).json({ error: err.message });
      }
      res.json({ ok: true, user_id: this.lastID, username, email });
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to register user" });
  }
});

app.post("/api/login", (req, res) => {
  const { username, email, password } = req.body;
  if ((!username && !email) || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const sql = username
    ? "SELECT * FROM users WHERE username = ?"
    : "SELECT * FROM users WHERE email = ?";
  const param = username || email;

  db.get(sql, [param], async (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(401).json({ error: "Invalid username/email or password" });

    const match = await bcrypt.compare(password, row.password_hash);
    if (!match) return res.status(401).json({ error: "Invalid username/email or password" });

    res.json({
      ok: true,
      user_id: row.user_id,
      username: row.username,
      email: row.email,
    });
  });
});

// ===== START SERVER =====
const PORT = process.env.PORT || 5175;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API listening on http://localhost:${PORT}`);
});
