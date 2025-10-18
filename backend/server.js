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
app.get("/favicon.ico", (_req, res) => res.status(204).end());

// ===== CONFIG =====
const SCORES_BASE = "https://api.sportsdata.io/v3/nba/scores/json";
const SD_SCORES_KEY = process.env.SPORTSDATA_API_KEY || "";

const ODDS_BASE = "https://api.the-odds-api.com/v4";
const ODDS_KEY = process.env.ODDS_API_KEY || "";
const ODDS_SPORT_KEY = process.env.ODDS_SPORT_KEY || "basketball_nba";
const ODDS_PRESEASON_KEY = process.env.ODDS_PRESEASON_KEY || "basketball_nba_preseason";

const BUILD_TAG = "2025-10-18-fixed-date-format";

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
  const resp = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": SD_SCORES_KEY },
  });
  console.log("[SportsDataIO]", resp.status, url);
  return resp;
}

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
  GSW: "Golden State Warriors", HOU: "Houston Rockets", IND: "Indiana Pacers",
  LAC: "Los Angeles Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies",
  MIA: "Miami Heat", MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves",
  NOP: "New Orleans Pelicans", NY: "New York Knicks", NYK: "New York Knicks",
  OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers",
  PHO: "Phoenix Suns", PHX: "Phoenix Suns", POR: "Portland Trail Blazers",
  SAC: "Sacramento Kings", SAS: "San Antonio Spurs", TOR: "Toronto Raptors",
  UTA: "Utah Jazz", WAS: "Washington Wizards",
};

const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

// ===== HEALTH =====
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    build: BUILD_TAG,
    scoresKey: Boolean(SD_SCORES_KEY),
    oddsKey: Boolean(ODDS_KEY),
  });
});

// ===== DATE FORMATTER =====
// Convert YYYY-MM-DD → YYYY-MMM-DD (e.g., 2025-10-18 → 2025-OCT-18)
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

// ===== SDIO ROUTES =====
app.get("/games/:date", async (req, res) => {
  try {
    const formatted = formatToSportsDataIO(req.params.date);
    const response = await sdioScores(`${SCORES_BASE}/GamesByDate/${formatted}`);
    const data = await response.json();
    res.status(response.ok ? 200 : response.status).json(data);
  } catch (e) {
    console.error("Error fetching games:", e);
    res.status(500).json({ error: "Failed to fetch games" });
  }
});

app.get("/games/next", async (req, res) => {
  try {
    const from = (req.query.from && String(req.query.from)) || ymd(new Date());
    const days = Number(req.query.days || 30);
    const out = await findNearestGames("forward", from, days);
    res.json(out);
  } catch (e) {
    console.error(e);
    res.status(500).json({
      found: false,
      date: null,
      games: [],
      error: "games_next_failed",
      detail: String(e),
    });
  }
});

app.get("/games/prev", async (req, res) => {
  try {
    const from = (req.query.from && String(req.query.from)) || ymd(new Date());
    const days = Number(req.query.days || 30);
    const out = await findNearestGames("backward", from, days);
    res.json(out);
  } catch (e) {
    console.error(e);
    res.status(500).json({
      found: false,
      date: null,
      games: [],
      error: "games_prev_failed",
      detail: String(e),
    });
  }
});

// ====== NEAREST GAMES HELPERS ======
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
 * @param {number} lookDays how many days to scan
 * @returns {{found:boolean, date:string|null, games:Array}}
 */
async function findNearestGames(direction, fromDate, lookDays = 30) {
  const max = Math.min(Math.max(1, Number(lookDays) || 30), 60);
  const step = direction === "backward" ? -1 : 1;

  for (let i = 0; i <= max; i++) {
    const date = i === 0 ? fromDate : addDaysStr(fromDate, i * step);
    const formattedDate = formatToSportsDataIO(date); // ✅ Convert for SportsDataIO
    const r = await sdioScores(`${SCORES_BASE}/GamesByDate/${formattedDate}`);
    if (!r.ok) continue;
    const games = await r.json().catch(() => []);
    if (Array.isArray(games) && games.length > 0) {
      return { found: true, date, games };
    }
  }
  return { found: false, date: null, games: [] };
}

// ===== START (Azure-friendly) =====
const PORT = process.env.PORT || 5000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Proxy + static site running on :${PORT}\n` +
      `Scores key present: ${Boolean(SD_SCORES_KEY)} | Odds key present: ${Boolean(
        ODDS_KEY
      )}\nBuild=${BUILD_TAG}`
  );
});
