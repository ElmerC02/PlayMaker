// ===== IMPORTS =====
import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
import cors from "cors";

// ===== SETUP =====
dotenv.config();

const app = express();
app.use(express.static("public"));
app.use(cors());
app.use(express.json());

// ===== CONFIG =====
const API_KEY = process.env.SPORTSDATA_API_KEY;
const BASE_URL = "https://api.sportsdata.io/v3/nba/scores/json";

// ===== HEALTH =====
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// ===== ROUTES =====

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

// ===== START SERVER (Azure-friendly) =====
const PORT = process.env.PORT || 5000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Proxy running on :${PORT}`);
});
