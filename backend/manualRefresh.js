// backend/manualRefresh.js
// Run manually to fetch the next game day + optionally cache odds right now.
//
// Usage:
//   node backend/manualRefresh.js
//   node backend/manualRefresh.js --odds
//
// Env needed:
//   SPORTSDATA_API_KEY (always)
//   ODDS_API_KEY (only if using --odds)

import fetch from "node-fetch";
import dotenv from "dotenv";
import { cacheOddsForEvents } from "./oddsCache.js";

import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root
dotenv.config({ path: path.resolve(__dirname, "../.env") });


// SportsDataIO (scores/games)
const SCORES_BASE = "https://api.sportsdata.io/v3/nba/scores/json";
const SD_SCORES_KEY = process.env.SPORTSDATA_API_KEY || "";

function ymd(d) {
  return new Date(d).toISOString().slice(0, 10);
}
function addDaysStr(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

async function sdioScores(url) {
  if (!SD_SCORES_KEY) {
    throw new Error("SPORTSDATA_API_KEY is not set");
  }
  const resp = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": SD_SCORES_KEY },
  });
  console.log("[SportsDataIO]", resp.status, url);
  return resp;
}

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
    if (games) return { found: true, date: d, games };
  }
  return { found: false, date: null, games: [] };
}

(async () => {
  const start = ymd(new Date());
  console.log(`[MANUAL] Scanning for next NBA game day starting from ${start}...`);

  const result = await findNextGameDay(start);

  if (!result.found) {
    console.log("[MANUAL] No games found in next 30 days.");
    process.exit(0);
  }

  console.log(`[MANUAL] Found ${result.games.length} games on ${result.date}`);
  console.log(
    result.games
      .slice(0, 10)
      .map((g) => `- ${g.AwayTeam} @ ${g.HomeTeam} (GameID: ${g.GameID})`)
      .join("\n")
  );
  if (result.games.length > 10) console.log(`...and ${result.games.length - 10} more`);

  // Optional: run odds cache immediately
  const wantsOdds = process.argv.includes("--odds");
  if (wantsOdds) {
    console.log("[MANUAL] --odds flag set. Caching odds now...");
    await cacheOddsForEvents();
    console.log("[MANUAL] Odds cache complete.");
  } else {
    console.log('[MANUAL] Skipping odds cache. Run with "--odds" to cache odds now.');
  }
})().catch((err) => {
  console.error("[MANUAL] Failed:", err);
  process.exit(1);
});
