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

// Basic request log (method + path)
app.use((req, _res, next) => {
  console.log(`[REQ] ${req.method} ${req.path}`);
  next();
});

app.use(cors());
app.use(express.json());

// Trust Azure’s front proxy so the limiter sees real client IPs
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

// ===== STATIC SITE (served from ../public) =====
const PUBLIC_DIR = path.join(__dirname, "..", "public");
app.use(express.static(PUBLIC_DIR));
app.get("/", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// Silence favicon 404s in the browser console
app.get("/favicon.ico", (_req, res) => res.status(204).end());

// ===== CONFIG =====
const API_KEY = process.env.SPORTSDATA_API_KEY;
// Scores base (box scores, games, players, injuries)
const SCORES_BASE = "https://api.sportsdata.io/v3/nba/scores/json";
// Odds base (markets, props)
const ODDS_BASE = "https://api.sportsdata.io/v3/nba/odds/json";

const BUILD_TAG = "2025-10-03-active-rosters+aliases+props-map";

// Helper to call SportsDataIO with header + simple logging
async function sdioFetch(url) {
  if (!API_KEY) {
    return {
      ok: false,
      status: 500,
      json: async () => ({ error: "SPORTSDATA_API_KEY is not set" }),
      text: async () => "SPORTSDATA_API_KEY is not set",
    };
  }
  const resp = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": API_KEY },
  });
  console.log("[SportsDataIO]", resp.status, url);
  return resp;
}

// ===== HEALTH + ROUTE LIST (debug) =====
app.get("/api/health", (_req, res) => res.json({ ok: true, build: BUILD_TAG }));
app.get("/__routes", (_req, res) => {
  const list = app._router.stack
    .filter((r) => r.route)
    .map((r) => `${Object.keys(r.route.methods).join(",").toUpperCase()} ${r.route.path}`);
  res.json(list);
});

// ===== PROXY ROUTES =====

// GET /games/:date
app.get("/games/:date", async (req, res) => {
  try {
    const date = req.params.date;
    const response = await sdioFetch(`${SCORES_BASE}/GamesByDate/${date}`);
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch {
    res.status(500).json({ error: "Failed to fetch games" });
  }
});

// GET /player-stats/:date
app.get("/player-stats/:date", async (req, res) => {
  try {
    const date = req.params.date;
    const response = await sdioFetch(`${SCORES_BASE}/PlayerGameStatsByDate/${date}`);
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch {
    res.status(500).json({ error: "Failed to fetch player stats" });
  }
});

// GET /boxscore/:id  (Scores v3)
app.get("/boxscore/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const response = await sdioFetch(`${SCORES_BASE}/BoxScore/${id}`);
    const text = await response.text();
    if (!response.ok) return res.status(response.status).send(text || "Failed to fetch box score");
    res.status(200).json(JSON.parse(text));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch box score", detail: String(e) });
  }
});

// GET /boxscore-or-fallback/:id  — returns BoxScore if available, else builds a light payload
app.get("/boxscore-or-fallback/:id", async (req, res) => {
  try {
    const id = String(req.params.id);

    // 1) Try BoxScore first
    const box = await sdioFetch(`${SCORES_BASE}/BoxScore/${id}`);
    if (box.ok) {
      const txt = await box.text();
      return res.status(200).json(JSON.parse(txt));
    }

    // 2) Fallback: search nearby dates for the game, then return team rosters
    const offsets = [0, -1, -2, -3];
    for (const d of offsets) {
      const dt = new Date();
      dt.setDate(dt.getDate() + d);
      const date = dt.toISOString().slice(0, 10);

      const gRes = await sdioFetch(`${SCORES_BASE}/GamesByDate/${date}`);
      if (!gRes.ok) continue;
      const games = await gRes.json();
      const g = Array.isArray(games) ? games.find((x) => String(x.GameID) === id) : null;
      if (!g) continue;

      const [homeR, awayR] = await Promise.all([
        sdioFetch(`${SCORES_BASE}/Players/${encodeURIComponent(g.HomeTeam)}`),
        sdioFetch(`${SCORES_BASE}/Players/${encodeURIComponent(g.AwayTeam)}`),
      ]);
      const [home, away] = await Promise.all([
        homeR.ok ? homeR.json() : [],
        awayR.ok ? awayR.json() : [],
      ]);

      return res.json({
        Game: {
          GameID: g.GameID,
          DateTime: g.DateTime,
          HomeTeam: g.HomeTeam,
          AwayTeam: g.AwayTeam,
          Status: g.Status,
          HomeTeamScore: g.HomeTeamScore,
          AwayTeamScore: g.AwayTeamScore,
        },
        HomeRoster: home,
        AwayRoster: away,
      });
    }

    res.status(404).json({ error: "No BoxScore and game not found near today" });
  } catch (e) {
    res.status(500).json({ error: "boxscore_fallback_failed", detail: String(e) });
  }
});

// GET /players  (all players, league-wide)
app.get("/players", async (_req, res) => {
  try {
    const response = await sdioFetch(`${SCORES_BASE}/Players`);
    const text = await response.text();
    if (!response.ok) return res.status(response.status).send(text || "Failed to fetch players");
    res.status(200).json(JSON.parse(text));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch players", detail: String(e) });
  }
});

// GET /injuries (league-wide) — useful for client fallback/debug
const injuriesHandler = async (_req, res) => {
  try {
    const r = await sdioFetch(`${SCORES_BASE}/Injuries`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "SportsDataIO injuries error");
    res.status(200).json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: "injuries_failed", detail: String(e) });
  }
};
app.get("/injuries", injuriesHandler);
app.get("/api/injuries", injuriesHandler); // alias

// GET /players/:team  -> Scores v3 Players/{TEAM} (team roster)
app.get("/players/:team", async (req, res) => {
  try {
    const team = String(req.params.team || "").toUpperCase();
    if (!team) return res.status(400).json({ error: "team is required" });

    const response = await sdioFetch(`${SCORES_BASE}/Players/${encodeURIComponent(team)}`);
    const text = await response.text();
    if (!response.ok) return res.status(response.status).send(text || "SportsDataIO roster error");

    res.status(200).json(JSON.parse(text));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch team players", detail: String(e) });
  }
});

// GET /players-active/:team -> Active roster minus OUT/DOUBTFUL (Injuries overlay)
const activePlayersHandler = async (req, res) => {
  try {
    const team = String(req.params.team || "").toUpperCase();
    if (!team) return res.status(400).json({ error: "team is required" });

    // 1) Team roster
    const rosterResp = await sdioFetch(`${SCORES_BASE}/Players/${encodeURIComponent(team)}`);
    const rosterText = await rosterResp.text();
    if (!rosterResp.ok) return res.status(rosterResp.status).send(rosterText || "SportsDataIO roster error");
    const roster = JSON.parse(rosterText);

    // 2) Injuries (league-wide), then filter to team
    const injResp = await sdioFetch(`${SCORES_BASE}/Injuries`);
    const injText = await injResp.text();
    if (!injResp.ok) return res.status(injResp.status).send(injText || "SportsDataIO injuries error");
    const injuries = JSON.parse(injText);

    const teamInjuries = new Map();
    for (const inj of injuries) {
      if ((inj.Team || "").toUpperCase() !== team) continue;
      const pid = inj.PlayerID ?? inj.StatsPlayerID ?? inj.NbaDotComPlayerID;
      if (pid != null) teamInjuries.set(Number(pid), String(inj.InjuryStatus || "").trim());
    }

    // Exclusion set (tighten as needed)
    const EXCLUDE = new Set(["OUT", "DOUBTFUL"]);

    const filtered = roster
      .filter(
        (p) =>
          p &&
          (p.Active === true || String(p.Status || "").toLowerCase() === "active")
      )
      .filter((p) => {
        const status = String(teamInjuries.get(Number(p.PlayerID)) || "").toUpperCase();
        return !EXCLUDE.has(status);
      })
      .map((p) => ({
        PlayerID: p.PlayerID,
        Name: `${p.FirstName ?? ""} ${p.LastName ?? ""}`.trim(),
        Team: p.Team,
        Position: p.Position,
        Status: p.Status ?? "Active",
        DepthChartPosition: p.DepthChartPosition ?? null,
      }));

    res.json(filtered);
  } catch (e) {
    res.status(500).json({ error: "players_active_failed", detail: String(e) });
  }
};
app.get("/players-active/:team", activePlayersHandler);
app.get("/playersActive/:team", activePlayersHandler);     // alias for safety
app.get("/api/players-active/:team", activePlayersHandler); // alias for safety

// ======== PLAYER PROPS (Betting) ========

// Direct odds call if you already have the **Odds GameID**
app.get("/props/by-odds-id/:id", async (req, res) => {
  try {
    const oddsId = String(req.params.id);
    const r = await sdioFetch(`${ODDS_BASE}/BettingPlayerPropsByGameID/${oddsId}`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "SDIO betting props error");
    const data = JSON.parse(t);
    // Normalize to array
    const arr = Array.isArray(data) ? data : (data ? [data] : []);
    res.json(arr);
  } catch (e) {
    res.status(500).json({ error: "props_by_odds_id_failed", detail: String(e) });
  }
});

// Helper: map a **Scores GameID** -> **Odds GameID** via date/teams
async function mapScoresIdToOddsId(scoresId) {
  // 1) Look up the Scores game for date/teams
  const boxRes = await sdioFetch(`${SCORES_BASE}/BoxScore/${scoresId}`);
  if (!boxRes.ok) return null;
  const box = await boxRes.json().catch(() => null);
  const game = box?.Game;
  if (!game?.DateTime || !game?.HomeTeam || !game?.AwayTeam) return null;

  const date = String(game.DateTime).slice(0, 10);
  const home = game.HomeTeam;
  const away = game.AwayTeam;

  // 2) Pull all odds games that date, find match on teams
  const oddsRes = await sdioFetch(`${ODDS_BASE}/OddsByDate/${date}`);
  if (!oddsRes.ok) return null;
  const odds = await oddsRes.json().catch(() => []);
  const match = (odds || []).find(
    (g) => g && g.HomeTeam === home && g.AwayTeam === away
  );
  return match?.GameID ?? null;
}

// Main route your frontend hits with the **Scores GameID**
// Tries BettingPlayerPropsByGameID with :id, and if empty, auto-maps to Odds GameID then retries.
async function propsForScoresIdHandler(req, res) {
  try {
    const id = String(req.params.id);

    // Attempt 1: assume caller already used the odds id
    const direct = await sdioFetch(`${ODDS_BASE}/BettingPlayerPropsByGameID/${id}`);
    const directText = await direct.text();
    if (!direct.ok) {
      // If the odds API says 404 or error, try mapping
      const mappedId = await mapScoresIdToOddsId(id);
      if (!mappedId) return res.status(direct.status).send(directText || "No props and no mapping found");
      const mapped = await sdioFetch(`${ODDS_BASE}/BettingPlayerPropsByGameID/${mappedId}`);
      const mappedText = await mapped.text();
      if (!mapped.ok) return res.status(mapped.status).send(mappedText || "Props fetch failed (mapped)");
      const mappedData = JSON.parse(mappedText);
      const arr = Array.isArray(mappedData) ? mappedData : (mappedData ? [mappedData] : []);
      return res.json(arr);
    }

    // direct.ok === true
    let data = [];
    try {
      const parsed = JSON.parse(directText);
      data = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    } catch {
      data = [];
    }

    // If we got empty array, try mapping as a second chance
    if (!data.length) {
      const mappedId = await mapScoresIdToOddsId(id);
      if (mappedId && mappedId !== id) {
        const mapped = await sdioFetch(`${ODDS_BASE}/BettingPlayerPropsByGameID/${mappedId}`);
        const mappedText = await mapped.text();
        if (mapped.ok) {
          const parsed = JSON.parse(mappedText);
          const arr = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
          return res.json(arr);
        }
      }
    }

    // Return whatever we have (could be empty array)
    return res.json(data);
  } catch (e) {
    res.status(500).json({ error: "props_failed", detail: String(e) });
  }
}

app.get("/props/:id", propsForScoresIdHandler);
app.get("/player-props/:id", propsForScoresIdHandler); // alias for your frontend

// ===== START (Azure-friendly) =====
const PORT = process.env.PORT || 5000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Proxy + static site (../public) running on :${PORT}  build=${BUILD_TAG}`);
});
