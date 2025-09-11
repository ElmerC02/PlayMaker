const express = require("express");
const cors = require("cors");
const sqlite3 = require("sqlite3").verbose();
const path = require("path");

const dbPath = path.resolve(__dirname, "../db/playmaker.db");
const db = new sqlite3.Database(dbPath);

const app = express();
app.use(cors());
app.use(express.json());

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

// Example: get games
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

// Players: by ?gameId=...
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

// Save a pick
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
    INSERT INTO picks (user_id, game_id, player_id, stat_type, line, over_under)
    VALUES (?, ?, ?, ?, ?, ?)
  `;

  db.run(sql, [user_id, game_id, player_id, stat_type, n, over_under], function (err) {
    if (err) {
      if (String(err).includes("UNIQUE")) {
        return res.status(409).json({ error: "Duplicate pick for same user/game/player/stat_type" });
      }
      return res.status(500).json({ error: err.message });
    }
    res.json({ ok: true, pick_id: this.lastID });
  });
});

// Get picks for a user
app.get("/api/picks", (req, res) => {
  const userId = req.query.userId;
  console.log("GET /api/picks userId=", userId);
  if (!userId) return res.status(400).json({ error: "userId is required" });

  const sql = `
    SELECT pk.pick_id, pk.created_at, pk.stat_type, pk.line, pk.over_under,
           pl.name AS player, tm.abbrev AS team, g.game_id, g.game_date
    FROM picks pk
    JOIN players pl ON pl.player_id = pk.player_id
    JOIN teams tm   ON tm.team_id = pl.team_id
    JOIN games g    ON g.game_id = pk.game_id
    WHERE pk.user_id = ?
    ORDER BY pk.created_at DESC
  `;

  db.all(sql, [userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});


const PORT = process.env.PORT || 5175;
app.listen(PORT, () => {
  console.log(`✅ PlayMaker API listening on http://localhost:${PORT}`);
});

