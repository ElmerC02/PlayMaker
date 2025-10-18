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
// Silence favicon 404s
app.get("/favicon.ico", (_req, res) => res.status(204).end());

// ===== CONFIG =====
// SportsDataIO (scores/players)
const SCORES_BASE = "https://api.sportsdata.io/v3/nba/scores/json";
const SD_SCORES_KEY = process.env.SPORTSDATA_API_KEY || "";

// The Odds API (player props)
const ODDS_BASE = "https://api.the-odds-api.com/v4";
const ODDS_KEY = process.env.ODDS_API_KEY || "";

// Sports to ask Odds API for (regular + preseason fallback)
const ODDS_SPORT_KEY = process.env.ODDS_SPORT_KEY || "basketball_nba";
const ODDS_PRESEASON_KEY = process.env.ODDS_PRESEASON_KEY || "basketball_nba_preseason";

// Build tag
const BUILD_TAG = "2025-10-03-sdio(schedules/rosters)+oddsapi(props)+preseason-fallback";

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
  ATL: "Atlanta Hawks",
  BOS: "Boston Celtics",
  BKN: "Brooklyn Nets",
  CHA: "Charlotte Hornets",
  CHI: "Chicago Bulls",
  CLE: "Cleveland Cavaliers",
  DAL: "Dallas Mavericks",
  DEN: "Denver Nuggets",
  DET: "Detroit Pistons",
  GSW: "Golden State Warriors",
  HOU: "Houston Rockets",
  IND: "Indiana Pacers",
  LAC: "Los Angeles Clippers",
  LAL: "Los Angeles Lakers",
  MEM: "Memphis Grizzlies",
  MIA: "Miami Heat",
  MIL: "Milwaukee Bucks",
  MIN: "Minnesota Timberwolves",
  NOP: "New Orleans Pelicans",
  NY:  "New York Knicks",
  NYK: "New York Knicks",
  OKC: "Oklahoma City Thunder",
  ORL: "Orlando Magic",
  PHI: "Philadelphia 76ers",
  PHO: "Phoenix Suns",
  PHX: "Phoenix Suns",
  POR: "Portland Trail Blazers",
  SAC: "Sacramento Kings",
  SAS: "San Antonio Spurs",
  TOR: "Toronto Raptors",
  UTA: "Utah Jazz",
  WAS: "Washington Wizards",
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

// Format YYYY-MM-DD -> YYYY-MMM-DD (e.g., 2025-10-18 → 2025-OCT-18)
function formatToSportsDataIO(dateStr) {
  try {
    const d = new Date(dateStr);
    const year = d.getFullYear();
    const month = d.toLocaleString("en-US", { month: "short" }).toUpperCase();
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`; // ✅ SportsDataIO format
  } catch {
    return dateStr; // fallback if invalid
  }
}

app.get("/games/:date", async (req, res) => {
  try {
    // Ensure date is clean YYYY-MM-DD
    const dateStr = String(req.params.date).split("T")[0];
    const isoRegex = /^\d{4}-\d{2}-\d{2}$/;

    if (!isoRegex.test(dateStr)) {
      return res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD" });
    }

    // Call SportsDataIO with the plain YYYY-MM-DD format
    const url = `${SCORES_BASE}/GamesByDate/${dateStr}`;
    const response = await sdioScores(url);
    const data = await response.json();

    res.status(response.ok ? 200 : response.status).json(data);
  } catch (e) {
    console.error("Error fetching games:", e);
    res.status(500).json({ error: "Failed to fetch games" });
  }
});



// Find next day with games starting from ?from=YYYY-MM-DD (defaults to "today" UTC) scanning up to ?days=30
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

// Find previous day with games starting from ?from=YYYY-MM-DD (defaults to "today" UTC) scanning up to ?days=30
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

// ======= ODDS API — PLAYER PROPS (Points/Rebounds/Assists) =======

// Resolve which Odds sport key to use: query ?sport=preseason | ?sport=regular | default attempt both
function resolveOddsSportKey(req) {
  const q = String(req.query.sport || "").toLowerCase();
  if (q === "preseason") return { primary: ODDS_PRESEASON_KEY, fallback: ODDS_SPORT_KEY };
  if (q === "regular")   return { primary: ODDS_SPORT_KEY,     fallback: ODDS_PRESEASON_KEY };
  // default: try regular, then preseason
  return { primary: ODDS_SPORT_KEY, fallback: ODDS_PRESEASON_KEY };
}

// Map SDIO Scores GameID -> Odds API eventId using date + team names, trying both regular & preseason keys
async function mapScoresIdToOddsEventId(scoresId, req) {
  const boxRes = await sdioScores(`${SCORES_BASE}/BoxScore/${scoresId}`);
  if (!boxRes.ok) return null;
  const box = await boxRes.json().catch(() => null);
  const game = box?.Game;
  if (!game?.DateTime || !game?.HomeTeam || !game?.AwayTeam) return null;

  const dateIso = String(game.DateTime);
  const dateDay = dateIso.slice(0, 10); // YYYY-MM-DD
  const homeName = TEAM_NAME_MAP[game.HomeTeam] || game.HomeTeam;
  const awayName = TEAM_NAME_MAP[game.AwayTeam] || game.AwayTeam;

  const { primary, fallback } = resolveOddsSportKey(req);

  // helper to search a sport key
  const searchSport = async (sportKey) => {
    const evRes = await oddsFetch(`/sports/${sportKey}/events`, {
      dateFormat: "iso",
      daysFrom: 5, // window
    });
    if (!evRes.ok) return null;
    const events = await evRes.json().catch(() => []);
    const cand = (events || []).find(
      (ev) =>
        ev &&
        norm(ev.home_team) === norm(homeName) &&
        norm(ev.away_team) === norm(awayName) &&
        String(ev.commence_time || "").slice(0, 10) === dateDay
    );
    return cand?.id || null;
  };

  // try primary then fallback
  return (await searchSport(primary)) || (await searchSport(fallback)) || null;
}

// Build SDIO roster name->rich map (id, team, position) for two teams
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

// Parse Odds API markets -> flat player prop rows
function flattenPlayerPropsFromOddsApi(eventOdds, playerMap) {
  const INTEREST = new Map([
    ["player_points", "points"],
    ["player_rebounds", "rebounds"],
    ["player_assists", "assists"],
  ]);

  const out = [];
  if (!eventOdds || !Array.isArray(eventOdds.bookmakers)) return out;

  for (const book of eventOdds.bookmakers) {
    if (!Array.isArray(book.markets)) continue;
    for (const m of book.markets) {
      const marketKey = INTEREST.get(m.key);
      if (!marketKey) continue;
      const outcomes = Array.isArray(m.outcomes) ? m.outcomes : [];
      const seen = new Set();
      for (const o of outcomes) {
        const playerName = (o.name || "").trim();
        if (!playerName || seen.has(norm(playerName))) continue;
        seen.add(norm(playerName));
        const line = Number(o.point);
        if (!Number.isFinite(line)) continue;

        const info = playerMap.get(norm(playerName));
        if (!info?.id) continue;

        out.push({
          PlayerID: info.id,
          Name: playerName,
          Team: info.team || "",
          Position: info.pos || "",
          StatType: marketKey,
          OverUnderPoints: line,
          Line: line,
        });
      }
    }
    // take first bookmaker with markets; remove break to merge across books
    break;
  }
  return out;
}

// Fetch props array for a Scores GameID (via Odds API). [] if none/unknown.
async function fetchPropsFromOddsApi(scoresGameId, req) {
  // 1) Core game for date + teams
  const boxRes = await sdioScores(`${SCORES_BASE}/BoxScore/${scoresGameId}`);
  if (!boxRes.ok) return [];
  const box = await boxRes.json().catch(() => null);
  const game = box?.Game;
  if (!game?.DateTime || !game?.HomeTeam || !game?.AwayTeam) return [];

  // 2) Resolve Odds event id (regular then preseason)
  const eventId = await mapScoresIdToOddsEventId(scoresGameId, req);
  if (!eventId) return [];

  // 3) Build name -> {id, team, pos} map from SDIO rosters
  const playerMap = await buildPlayerMap(game.HomeTeam, game.AwayTeam);

  // 4) Pull event odds with player markets (try primary then fallback sport key)
  const { primary, fallback } = resolveOddsSportKey(req);

  const fetchEventOdds = async (sportKey) => {
    const r = await oddsFetch(`/sports/${sportKey}/events/${eventId}/odds`, {
      regions: "us",
      markets: "player_points,player_rebounds,player_assists",
      oddsFormat: "american",
      dateFormat: "iso",
    });
    if (!r.ok) return null;
    const raw = await r.json().catch(() => null);
    const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const eventOdds = items.find((x) => x && Array.isArray(x.bookmakers)) || items[0] || null;
    return eventOdds || null;
  };

  let eventOdds = await fetchEventOdds(primary);
  if (!eventOdds) eventOdds = await fetchEventOdds(fallback);
  if (!eventOdds) return [];

  // 5) Flatten for client normalizer shape
  return flattenPlayerPropsFromOddsApi(eventOdds, playerMap);
}

// ===== Routes your frontend calls =====

// Canonical: Scores GameID -> props (Points/Rebounds/Assists).
// Optional query: ?sport=preseason | ?sport=regular
app.get("/props/:id", async (req, res) => {
  try {
    const arr = await fetchPropsFromOddsApi(String(req.params.id), req);
    res.json(arr);
  } catch (e) {
    console.error("props_failed", e);
    res.json([]); // never hard fail for UI
  }
});

// Aliases used by your game.js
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

// ====== NEAREST GAMES HELPERS ======
function ymd(d) {
  // format Date -> 'YYYY-MM-DD' in UTC to match SDIO date expectations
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

  // step is +1 for forward, -1 for backward
  const step = direction === "backward" ? -1 : 1;

  for (let i = 0; i <= max; i++) {
    const date = i === 0 ? fromDate : addDaysStr(fromDate, i * step);
    const r = await sdioScores(`${SCORES_BASE}/GamesByDate/${date}`);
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
    `Proxy + static site (../public) running on :${PORT}  build=${BUILD_TAG}\n` +
    `Scores key present: ${Boolean(SD_SCORES_KEY)} | Odds key present: ${Boolean(ODDS_KEY)} | ` +
    `Odds sport=${ODDS_SPORT_KEY} | preseason=${ODDS_PRESEASON_KEY}`
  );
});