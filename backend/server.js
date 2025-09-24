// ===== IMPORTS =====
import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ===== INIT =====
dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

// Resolve __dirname for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ===== STATIC SITE (served from ./public) =====
// In CI we copy repo-root /public into backend/public before deploy.
// This serves your index.html and assets at "/".
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ===== CONFIG =====
const API_KEY = process.env.SPORTSDATA_API_KEY;
const BASE_URL = "https://api.sportsdata.io/v3/nba/scores/json";

// ===== HEALTH =====
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// ===== PROXY ROUTES =====

// GET /games/:date
app.get("/games/:date", async (req, res) => {
  try {
    const date = req.params.date;
    const response = await fetch(`${BASE_URL}/GamesByDate/${date}`, {
      headers: { "Ocp-Apim-Subscription-Key": API_KEY }
    });
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch games" });
  }
});

// GET /player-stats/:date
app.get("/player-stats/:date", async (req, res) => {
  try {
    const date = req.params.date;
    const response = await fetch(`${BASE_URL}/PlayerGameStatsByDate/${date}`, {
      headers: { "Ocp-Apim-Subscription-Key": API_KEY }
    });
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch player stats" });
  }
});

// GET /boxscore/:id
app.get("/boxscore/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const response = await fetch(
      `https://api.sportsdata.io/v3/nba/stats/json/BoxScore/${id}`,
      { headers: { "Ocp-Apim-Subscription-Key": API_KEY } }
    );
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch box score" });
  }
});

// GET /players
app.get("/players", async (_req, res) => {
  try {
    const response = await fetch(
      "https://api.sportsdata.io/v3/nba/scores/json/Players",
      { headers: { "Ocp-Apim-Subscription-Key": API_KEY } }
    );
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch players" });
  }
});

// ===== START (Azure-friendly) =====
const PORT = process.env.PORT || 5000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Proxy + static site running on :${PORT}`);
});
