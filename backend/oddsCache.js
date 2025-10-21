// backend/oddsCache.js
import fetch from "node-fetch";
import fs from "fs";
import path from "path";

const CACHE_FILE = path.resolve("./backend/dailyOdds.json");
const API_BASE = "https://api.the-odds-api.com/v4/sports/basketball_nba";
const API_KEY = process.env.ODDS_API_KEY;

// --- helper ---
function toPacificDate(utcTime) {
  return new Date(utcTime).toLocaleDateString("en-CA", {
    timeZone: "America/Los_Angeles",
  });
}

/**
 * Build cache using a provided list of events (filtered for today's games)
 */
export async function cacheOddsForEvents() {
  console.log("[ODDS CACHE] Fetching all NBA events from The Odds API...");
  const res = await fetch(`${API_BASE}/events?regions=us&bookmakers=bovada&markets=player_points&apiKey=${API_KEY}`);
  if (!res.ok) {
    console.error(`[ODDS CACHE] Failed to fetch events (${res.status})`);
    return;
  }

  const events = await res.json();
  const allOdds = [];

  for (const ev of events) {
    const { id: eventId, home_team, away_team, commence_time } = ev;
    console.log(`[ODDS CACHE] Fetching player odds for ${home_team} vs ${away_team}`);
    const url = `${API_BASE}/events/${eventId}/odds?regions=us&bookmakers=bovada&markets=player_points&oddsFormat=american&apiKey=${API_KEY}`;
    const evRes = await fetch(url);
    if (!evRes.ok) {
      console.warn(`[ODDS CACHE] Skipping ${home_team} vs ${away_team} (${evRes.status})`);
      continue;
    }

    const oddsData = await evRes.json();
    allOdds.push({ eventId, home_team, away_team, commence_time, odds: oddsData });
  }

  fs.writeFileSync(CACHE_FILE, JSON.stringify({
    timestamp: Date.now(),
    data: allOdds,
    lookup: Object.fromEntries(allOdds.map(ev => [
      `${ev.home_team}|${ev.away_team}`.toLowerCase(), ev.eventId
    ])),
  }, null, 2));

  console.log(`✅ Cached ${allOdds.length} games with player props`);
}


/**
 * Read cache from disk if available
 */
export function getCachedOdds() {
  if (!fs.existsSync(CACHE_FILE)) return null;
  try {
    const json = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    return json;
  } catch {
    return null;
  }
}