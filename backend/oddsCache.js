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
export async function cacheOddsForEvents(events = []) {
  if (!events.length) {
    console.log("[ODDS CACHE] No events provided to cache.");
    return;
  }

  const todayPacific = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Los_Angeles",
  });

  const allOdds = [];
  for (const ev of events) {
    const { id: eventId, home_team, away_team, commence_time } = ev;
    console.log(`[ODDS CACHE] Fetching player odds for ${home_team} vs ${away_team}`);

    const url = `${API_BASE}/events/${eventId}/odds?regions=us&bookmakers=bovada&markets=player_points&oddsFormat=american&apiKey=${API_KEY}`;
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[ODDS CACHE] Skipping ${home_team} vs ${away_team} (${res.status})`);
      continue;
    }

    const oddsData = await res.json();
    allOdds.push({ eventId, home_team, away_team, commence_time, odds: oddsData });
  }

  // ✅ Build lookup and save
  const lookup = {};
  for (const ev of allOdds) {
    lookup[`${ev.home_team}|${ev.away_team}`.toLowerCase()] = ev.eventId;
  }

  fs.writeFileSync(
    CACHE_FILE,
    JSON.stringify({
      timestamp: Date.now(),
      data: allOdds,
      lookup,
    }, null, 2)
  );

  console.log(`✅ Cached ${allOdds.length} games with player props for ${todayPacific}`);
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