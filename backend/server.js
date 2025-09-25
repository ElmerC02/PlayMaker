// ===== IMPORTS =====
import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
import cors from "cors";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ===== INIT =====
dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

// Trust Azure’s front proxy so rate limiter sees real client IPs
app.set("trust proxy", 1);

// Global rate limit: 120 req/min/IP (skip health)
const limiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (req) => req.path === "/api/health",
});
app.use(limiter);

// Resolve __dirname for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ===== STATIC SITE (served from ./public) =====
// In CI we copy repo-root /public into backend/public before deploy.
// This serves your index.html and assets at "/".
app.use(express.static(path.join(__dirname, "..", "public")));
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

// ===== CONFIG =====
const API_KEY = process.env.SPORTSDATA_API_KEY;
const BASE_URL = "https://api.sportsdata.io/v3/nba/scores/json";

// Helper to call SportsDataIO with header + simple logging
async function sdioFetch(url) {
  if (!API_KEY) {
    return { ok: false, status: 500, json: async () => ({ error: "SPORTSDATA_API_KEY is not set" }) };
  }
  const resp = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": API_KEY },
  });
  // Optional: log upstream status to App Service Log Stream
  console.log("[SportsDataIO]", resp.status, url);
  return resp;
}

// ===== HEALTH =====
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// ===== PROXY ROUTES =====

// GET /games/:date
app.get("/games/:date", async (req, res) => {
  try {
    const date = req.params.date;
    const response = await sdioFetch(`${BASE_URL}/GamesByDate/${date}`);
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
    const response = await sdioFetch(`${BASE_URL}/PlayerGameStatsByDate/${date}`);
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
    const response = await sdioFetch(
      `https://api.sportsdata.io/v3/nba/stats/json/BoxScore/${id}`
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
    const response = await sdioFetch(
      "https://api.sportsdata.io/v3/nba/scores/json/Players"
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
