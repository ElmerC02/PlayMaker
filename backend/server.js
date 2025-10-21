// ===== IMPORTS =====
import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
import cors from "cors";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "fs";
import cron from "node-cron";


let GAME_DAY_CACHE = { date: null, games: [] };
let LAST_CHECK = null;

// ===== INIT =====
dotenv.config();
const app = express();

// Basic request log (method + path)
app.use((req, _res, next) => {
  console.log(`[REQ] ${req.method} ${req.path}`);
  next();
});

const ALLOWED_ORIGINS = new Set([
  "https://eocyber.net",          // ✅ your real frontend
  "https://www.eocyber.net",      // optional www
  "https://proxy.eocyber.net",    // proxy itself
  "https://api.eocyber.net",      // internal API
  "http://localhost:5173"         // local dev
]);

app.use(cors({
  origin(origin, cb) {
    // Allow same-origin requests, frontend, and direct calls
    if (!origin || ALLOWED_ORIGINS.has(origin)) {
      return cb(null, true);
    }
    console.warn("Blocked CORS origin:", origin);
    return cb(new Error("CORS not allowed"), false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true,
}));


app.use(express.json());

// Trust front proxy so the limiter sees real client IPs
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
// Silence favicon 404s
app.get("/favicon.ico", (_req, res) => res.status(204).end());

// ===== CONFIG =====
// SportsDataIO (scores/players)
const SCORES_BASE = "https://api.sportsdata.io/v3/nba/scores/json";
const SD_SCORES_KEY = process.env.SPORTSDATA_API_KEY || "";

// The Odds API (player props)
const ODDS_BASE = "https://api.the-odds-api.com/v4";
const ODDS_KEY = process.env.ODDS_API_KEY || "";

// ===== DAILY ODDS CACHE =====
const CACHE_FILE = path.join(__dirname, "dailyOdds.json");
let DAILY_ODDS_CACHE = null;

function loadCachedOdds() {
  if (fs.existsSync(CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
      DAILY_ODDS_CACHE = parsed;
      console.log("[CACHE] Loaded daily odds cache");
    } catch (err) {
      console.error("[CACHE] Failed to parse cache:", err);
    }
  }
}

function saveCachedOdds(data) {
  DAILY_ODDS_CACHE = data;
  fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2));
  console.log("[CACHE] Daily odds cache saved");
}


// Sports to ask Odds API for (regular + preseason fallback)
const ODDS_SPORT_KEY = process.env.ODDS_SPORT_KEY || "basketball_nba";
const ODDS_PRESEASON_KEY = process.env.ODDS_PRESEASON_KEY || "basketball_nba_preseason";

// Build tag
const BUILD_TAG = "2025-10-18-fullfile-fix";

// ===== HELPERS =====
async function sdioScores(url) {
  if (!SD_SCORES_KEY) {
    return {
      ok: false,
      status: 500,
      json: async () => ({ error: "SPORTSDATA_API_KEY is not set" }),
      text: async () => "SPORTSDATA_API_KEY is not set",
    };
  }
  const resp = await fetch(url, { headers: { "Ocp-Apim-Subscription-Key": SD_SCORES_KEY } });
  console.log("[SportsDataIO]", resp.status, url);
  return resp;
}

// Odds API auto-appends apiKey query param
function withQuery(url, q) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(q || {})) {
    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  }
  return u.toString();
}
async function oddsFetch(pathname, params = {}) {
  if (!ODDS_KEY) {
    return {
      ok: false,
      status: 500,
      json: async () => ({ error: "ODDS_API_KEY is not set" }),
      text: async () => "ODDS_API_KEY is not set",
    };
  }
  const url = withQuery(`${ODDS_BASE}${pathname}`, { apiKey: ODDS_KEY, ...params });
  const resp = await fetch(url);
  console.log("[OddsAPI]", resp.status, url);
  return resp;
}

// Map SDIO team abbreviations to OddsAPI team names
const TEAM_NAME_MAP = {
  ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets",
  CHA: "Charlotte Hornets", CHI: "Chicago Bulls", CLE: "Cleveland Cavaliers",
  DAL: "Dallas Mavericks", DEN: "Denver Nuggets", DET: "Detroit Pistons",
  GS: "Golden State Warriors", HOU: "Houston Rockets", IND: "Indiana Pacers",
  LAC: "Los Angeles Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies",
  MIA: "Miami Heat", MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves",
  NO: "New Orleans Pelicans", NY: "New York Knicks", NYK: "New York Knicks",
  OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers",
  PHO: "Phoenix Suns", PHX: "Phoenix Suns", POR: "Portland Trail Blazers",
  SAC: "Sacramento Kings", SA: "San Antonio Spurs", TOR: "Toronto Raptors",
  UTA: "Utah Jazz", WAS: "Washington Wizards",
};

// Case/spacing-insensitive compare
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

// ===== HEALTH =====
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    build: BUILD_TAG,
    scoresKey: Boolean(SD_SCORES_KEY),
    oddsKey: Boolean(ODDS_KEY),
    oddsSportKey: ODDS_SPORT_KEY,
    oddsPreseasonKey: ODDS_PRESEASON_KEY,
  });
});
app.get("/__routes", (_req, res) => {
  const list = app._router.stack
    .filter((r) => r.route)
    .map((r) => `${Object.keys(r.route.methods).join(",").toUpperCase()} ${r.route.path}`);
  res.json(list);
});

// ===== SDIO PROXY ROUTES =====

// ✅ New: format dates for SportsDataIO
function formatToSportsDataIO(dateStr) {
  try {
    const d = new Date(dateStr);
    const year = d.getFullYear();
    const month = d.toLocaleString("en-US", { month: "short" }).toUpperCase();
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  } catch {
    return dateStr;
  }
}

app.get("/games/today", async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const now = Date.now();

    // reuse within same day
    if (GAME_DAY_CACHE.date && LAST_CHECK && new Date(LAST_CHECK).getDate() === new Date().getDate()) {
      console.log("[CACHE HIT] Returning cached game day", GAME_DAY_CACHE.date);
      return res.json({ found: true, date: GAME_DAY_CACHE.date, games: GAME_DAY_CACHE.games });
    }

    console.log("[SCAN] Finding next game day from", today);
    const result = await findNearestGames("forward", today, 30);
    LAST_CHECK = now;
    if (result.found) GAME_DAY_CACHE = { date: result.date, games: result.games };

    res.json(result);
  } catch (e) {
    console.error(e);
    res.status(500).json({ found: false, date: null, games: [], error: String(e) });
  }
});


app.get("/games/:date", async (req, res) => {
  try {
    const rawDate = String(req.params.date || "").trim();

    // Try to parse into a valid date (defaults to today if invalid)
    const testDate = new Date(rawDate);
    if (isNaN(testDate.getTime())) {
      console.warn(`[WARN] Invalid or missing date "${rawDate}", defaulting to today`);
    }
    const cleanDate = isNaN(testDate.getTime())
      ? new Date().toISOString().slice(0, 10)
      : testDate.toISOString().slice(0, 10);

    // Always call SportsDataIO with YYYY-MM-DD format
    const response = await sdioScores(`${SCORES_BASE}/GamesByDate/${cleanDate}`);
    const data = await response.json();

    res.status(response.ok ? 200 : response.status).json(data);
  } catch (e) {
    console.error("Error fetching games:", e);
    res.status(500).json({ error: "Failed to fetch games" });
  }
});

// ======== EXISTING ROUTES REMAIN INTACT ========

// next / prev
app.get("/games/next", async (req, res) => {
  try {
    const from = (req.query.from && String(req.query.from)) || ymd(new Date());
    const days = Number(req.query.days || 30);
    const out = await findNearestGames("forward", from, days);
    res.json(out);
  } catch (e) {
    res.status(500).json({ found: false, date: null, games: [], error: "games_next_failed", detail: String(e) });
  }
});

app.get("/games/prev", async (req, res) => {
  try {
    const from = (req.query.from && String(req.query.from)) || ymd(new Date());
    const days = Number(req.query.days || 30);
    const out = await findNearestGames("backward", from, days);
    res.json(out);
  } catch (e) {
    res.status(500).json({ found: false, date: null, games: [], error: "games_prev_failed", detail: String(e) });
  }
});

// ===== Player stats, boxscore, rosters, injuries, etc. (unchanged)
app.get("/player-stats/:date", async (req, res) => {
  try {
    const response = await sdioScores(`${SCORES_BASE}/PlayerGameStatsByDate/${req.params.date}`);
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch {
    res.status(500).json({ error: "Failed to fetch player stats" });
  }
});

app.get("/boxscore/:id", async (req, res) => {
  try {
    const r = await sdioScores(`${SCORES_BASE}/BoxScore/${req.params.id}`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "Failed to fetch box score");
    res.status(200).json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch box score", detail: String(e) });
  }
});

app.get("/boxscore-or-fallback/:id", async (req, res) => {
  try {
    const id = String(req.params.id);
    const box = await sdioScores(`${SCORES_BASE}/BoxScore/${id}`);
    if (box.ok) {
      const txt = await box.text();
      return res.status(200).json(JSON.parse(txt));
    }
    const offsets = [0, -1, -2, -3];
    for (const d of offsets) {
      const dt = new Date();
      dt.setDate(dt.getDate() + d);
      const date = dt.toISOString().slice(0, 10);
      const gRes = await sdioScores(`${SCORES_BASE}/GamesByDate/${date}`);
      if (!gRes.ok) continue;
      const games = await gRes.json();
      const g = Array.isArray(games) ? games.find((x) => String(x.GameID) === id) : null;
      if (!g) continue;
      const [homeR, awayR] = await Promise.all([
        sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(g.HomeTeam)}`),
        sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(g.AwayTeam)}`),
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

// ✅ Rest of the routes (players, injuries, props, etc.) stay exactly the same
// ===== [unchanged content from your original file continues below...] =====

// ===== Utilities =====
function ymd(d) {
  return new Date(d).toISOString().slice(0, 10);
}
function addDaysStr(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

/**
 * Find the first day (inclusive) in the given direction that has games.
 * @param {'forward'|'backward'} direction
 * @param {string} fromDate 'YYYY-MM-DD'
 * @param {number} lookDays how many days to scan (cap at 60)
 * @returns {{found:boolean, date:string|null, games:Array}}
 */
async function findNearestGames(direction, fromDate, lookDays = 30) {
  const max = Math.min(Math.max(1, Number(lookDays) || 30), 60);
  const step = direction === "backward" ? -1 : 1;

  console.log(`[findNearestGames] scanning ${direction} from ${fromDate}`);

  for (let i = 0; i <= max; i++) {
    const date = i === 0 ? fromDate : addDaysStr(fromDate, i * step);
    console.log(`[CHECKING] ${date}`);

    const r = await sdioScores(`${SCORES_BASE}/GamesByDate/${date}`);
    console.log(`[RESULT] ${r.status} for ${date}`);

    if (!r.ok) continue;

    const games = await r.json().catch(() => []);
    if (Array.isArray(games) && games.length > 0) {
      console.log(`[FOUND] ${games.length} games on ${date}`);
      return { found: true, date, games };
    }
  }

  console.warn(`[WARN] No games found in ${lookDays} days from ${fromDate}`);
  return { found: false, date: null, games: [] };
}

app.get("/players", async (_req, res) => {
  try {
    const r = await sdioScores(`${SCORES_BASE}/Players`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "Failed to fetch players");
    res.status(200).json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch players", detail: String(e) });
  }
});

const injuriesHandler = async (_req, res) => {
  try {
    const r = await sdioScores(`${SCORES_BASE}/Injuries`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "SportsDataIO injuries error");
    res.status(200).json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: "injuries_failed", detail: String(e) });
  }
};
app.get("/injuries", injuriesHandler);
app.get("/api/injuries", injuriesHandler);

app.get("/players/:team", async (req, res) => {
  try {
    const team = String(req.params.team || "").toUpperCase();
    if (!team) return res.status(400).json({ error: "team is required" });
    const r = await sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(team)}`);
    const t = await r.text();
    if (!r.ok) return res.status(r.status).send(t || "SportsDataIO roster error");
    res.status(200).json(JSON.parse(t));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch team players", detail: String(e) });
  }
});

const activePlayersHandler = async (req, res) => {
  try {
    const team = String(req.params.team || "").toUpperCase();
    if (!team) return res.status(400).json({ error: "team is required" });

    const rosterResp = await sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(team)}`);
    const rosterText = await rosterResp.text();
    if (!rosterResp.ok) return res.status(rosterResp.status).send(rosterText || "SportsDataIO roster error");
    const roster = JSON.parse(rosterText);

    const injResp = await sdioScores(`${SCORES_BASE}/Injuries`);
    const injText = await injResp.text();
    if (!injResp.ok) return res.status(injResp.status).send(injText || "SportsDataIO injuries error");
    const injuries = JSON.parse(injText);

    const teamInjuries = new Map();
    for (const inj of injuries) {
      if ((inj.Team || "").toUpperCase() !== team) continue;
      const pid = inj.PlayerID ?? inj.StatsPlayerID ?? inj.NbaDotComPlayerID;
      if (pid != null) teamInjuries.set(Number(pid), String(inj.InjuryStatus || "").trim());
    }

    const EXCLUDE = new Set(["OUT", "DOUBTFUL"]);
    const filtered = roster
      .filter((p) => p && (p.Active === true || String(p.Status || "").toLowerCase() === "active"))
      .filter((p) => !EXCLUDE.has(String(teamInjuries.get(Number(p.PlayerID)) || "").toUpperCase()))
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
app.get("/playersActive/:team", activePlayersHandler);
app.get("/api/players-active/:team", activePlayersHandler);

async function fetchDailyOdds() {
  try {
    console.log("[ODDS CACHE] Fetching fresh daily odds...");
    const url = `${ODDS_BASE}/sports/${ODDS_SPORT_KEY}/odds/?regions=us&markets=player_points&oddsFormat=american&apiKey=${ODDS_KEY}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch odds (${res.status})`);
    const data = await res.json();
    saveCachedOdds({ timestamp: Date.now(), data });
  } catch (err) {
    console.error("[ODDS CACHE] Error fetching odds:", err);
  }
}

// Load cache on startup
loadCachedOdds();

// Schedule new odds fetch every day at midnight
cron.schedule("0 0 * * *", fetchDailyOdds);

// Fetch once immediately on startup
fetchDailyOdds();


// ======= ODDS API — PLAYER PROPS (Points/Rebounds/Assists) =======

function resolveOddsSportKey(req) {
  const q = String(req.query.sport || "").toLowerCase();
  if (q === "preseason") return { primary: ODDS_PRESEASON_KEY, fallback: ODDS_SPORT_KEY };
  if (q === "regular") return { primary: ODDS_SPORT_KEY, fallback: ODDS_PRESEASON_KEY };
  return { primary: ODDS_SPORT_KEY, fallback: ODDS_PRESEASON_KEY };
}

async function mapScoresIdToOddsEventId(scoresId, req) {
  const boxRes = await sdioScores(`${SCORES_BASE}/BoxScore/${scoresId}`);
  if (!boxRes.ok) return null;
  const box = await boxRes.json().catch(() => null);
  const game = box?.Game;
  if (!game?.DateTime || !game?.HomeTeam || !game?.AwayTeam) return null;

  const dateIso = String(game.DateTime);
  const dateDay = dateIso.slice(0, 10);
  const homeName = TEAM_NAME_MAP[game.HomeTeam] || game.HomeTeam;
  const awayName = TEAM_NAME_MAP[game.AwayTeam] || game.AwayTeam;

  const { primary, fallback } = resolveOddsSportKey(req);

  const searchSport = async (sportKey) => {
    const evRes = await oddsFetch(`/sports/${sportKey}/events`, {
      dateFormat: "iso",
      daysFrom: 5,
    });
    if (!evRes.ok) return null;
    const events = await evRes.json().catch(() => []);
    const cand = (events || []).find((ev) => {
      if (!ev) return false;
      if (norm(ev.home_team) !== norm(homeName)) return false;
      if (norm(ev.away_team) !== norm(awayName)) return false;

      const evDate = new Date(ev.commence_time);
      const gameDate = new Date(game.DateTime);

      const diffDays = Math.abs(
        Math.floor((evDate - gameDate) / (1000 * 60 * 60 * 24))
      );

      // allow same day or 1-day difference (UTC vs local)
      return diffDays <= 1;
    });

    return cand?.id || null;
  };

  return (await searchSport(primary)) || (await searchSport(fallback)) || null;
}

async function buildPlayerMap(homeAbbr, awayAbbr) {
  const [hr, ar] = await Promise.all([
    sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(homeAbbr)}`),
    sdioScores(`${SCORES_BASE}/Players/${encodeURIComponent(awayAbbr)}`),
  ]);
  const [home, away] = await Promise.all([
    hr.ok ? hr.json() : [],
    ar.ok ? ar.json() : [],
  ]);
  const map = new Map();
  const add = (p) => {
    const name = `${p.FirstName ?? ""} ${p.LastName ?? ""}`.trim();
    if (!name) return;
    map.set(norm(name), {
      id: Number(p.PlayerID),
      team: p.Team || "",
      pos: p.Position || "",
    });
  };
  (home || []).forEach(add);
  (away || []).forEach(add);
  return map;
}

function flattenPlayerPropsFromOddsApi(eventOdds, playerMap) {
  const out = [];
  const BOOK_KEY = "bovada"; // only pull from Bovada
  const MARKET_KEY = "player_points"; // only player points

  // Find Bovada among all bookmakers
  const bovada = eventOdds.bookmakers.find(b => b.key === BOOK_KEY);
  if (!bovada) return out;

  // Find the player_points market
  const market = bovada.markets.find(m => m.key === MARKET_KEY);
  if (!market) return out;

  for (const o of market.outcomes) {
    const playerName = (o.description || "").trim(); // Bovada uses "description" for player names
    if (!playerName) continue;

    // Match player name to SportsDataIO player map
    let info = playerMap.get(norm(playerName));
    if (!info) {
      // Fuzzy match fallback (helps match "Jabari Smith Jr" vs "Jabari Smith")
      const lower = norm(playerName);
      for (const [k, v] of playerMap.entries()) {
        if (lower.includes(k) || k.includes(lower)) {
          info = v;
          break;
        }
      }
    }

    // If matched, push prop entry
    if (info?.id) {
      out.push({
        PlayerID: info.id,
        Name: playerName,
        StatType: "points",
        Line: Number(o.point),
        Price: o.price,
        Book: "Bovada"
      });
    }
  }

  return out;
}


async function fetchPropsFromOddsApi(scoresGameId, req) {
  try {
    if (!DAILY_ODDS_CACHE?.data) {
      console.warn("[PROPS] No cached odds available");
      return [];
    }

    // Find the game from SportsDataIO so we can match teams
    let game = null;
    for (let i = 0; i < 7 && !game; i++) {
      const date = addDaysStr(ymd(new Date()), i);
      const res = await sdioScores(`${SCORES_BASE}/GamesByDate/${date}`);
      if (!res.ok) continue;
      const games = await res.json().catch(() => []);
      game = (games || []).find((g) => String(g.GameID) === String(scoresGameId));
    }
    if (!game) return [];

    const homeName = TEAM_NAME_MAP[game.HomeTeam] || game.HomeTeam;
    const awayName = TEAM_NAME_MAP[game.AwayTeam] || game.AwayTeam;

    // Match the event in the cached odds
    const events = DAILY_ODDS_CACHE.data || [];
    const event = events.find(
      (ev) =>
        norm(ev.home_team) === norm(homeName) &&
        norm(ev.away_team) === norm(awayName)
    );
    if (!event) {
      console.warn(`[PROPS] No cached event for ${homeName} vs ${awayName}`);
      return [];
    }

    const playerMap = await buildPlayerMap(game.HomeTeam, game.AwayTeam);
    return flattenPlayerPropsFromOddsApi(event, playerMap);
  } catch (err) {
    console.error("[PROPS] fetchPropsFromOddsApi failed", err);
    return [];
  }
}

app.get("/props/:id", async (req, res) => {
  try {
    const arr = await fetchPropsFromOddsApi(String(req.params.id), req);
    res.json(arr);
  } catch (e) {
    console.error("props_failed", e);
    res.json([]);
  }
});

app.get("/player-props/:id", async (req, res) => {
  try {
    const arr = await fetchPropsFromOddsApi(String(req.params.id), req);
    res.json(arr);
  } catch {
    res.json([]);
  }
});
app.get("/player-props-or-fallback/:id", async (req, res) => {
  try {
    const arr = await fetchPropsFromOddsApi(String(req.params.id), req);
    res.json(arr);
  } catch {
    res.json([]);
  }
});

// ===== AUTO-UPDATE NEXT GAME DATE =====
let currentGameDay = null;

// helper to check if a day has games
async function hasGamesOn(dateStr) {
  const r = await sdioScores(`${SCORES_BASE}/GamesByDate/${dateStr}`);
  if (!r.ok) return false;
  const games = await r.json().catch(() => []);
  return Array.isArray(games) && games.length > 0 ? games : false;
}

async function findNextGameDay(startDate = ymd(new Date())) {
  for (let i = 0; i < 30; i++) {
    const d = addDaysStr(startDate, i);
    const games = await hasGamesOn(d);
    if (games) {
      currentGameDay = d;
      console.log(`[GAME DAY SET] Next game day found: ${d}`);
      return { date: d, games };
    }
  }
  console.warn("[GAME DAY] No games found in next 30 days.");
  currentGameDay = null;
  return { date: null, games: [] };
}

// initial check when server starts
(async () => {
  console.log("[GAME DAY INIT] Checking for games...");
  await findNextGameDay();
})();

// schedule daily refresh at midnight
setInterval(async () => {
  const now = new Date();
  if (now.getHours() === 0 && now.getMinutes() < 5) {
    console.log("[GAME DAY REFRESH] Midnight check triggered");
    await findNextGameDay();
  }
}, 60 * 1000); // check every minute to catch the midnight window

// ===== START =====
const PORT = process.env.PORT || 5000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Proxy + static site (../public) running on :${PORT}  build=${BUILD_TAG}\n` +
    `Scores key present: ${Boolean(SD_SCORES_KEY)} | Odds key present: ${Boolean(ODDS_KEY)} | ` +
    `Odds sport=${ODDS_SPORT_KEY} | preseason=${ODDS_PRESEASON_KEY}`
  );
});