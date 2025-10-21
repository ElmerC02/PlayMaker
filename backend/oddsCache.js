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
 * Build cache for *today’s* NBA games only
 */
export async function cacheOddsForEvents() {
  console.log("[ODDS CACHE] Fetching all NBA events from The Odds API...");
  const res = await fetch(
    `${API_BASE}/events?regions=us&bookmakers=draftkings&markets=player_points&apiKey=${API_KEY}`
  );
  if (!res.ok) {
    console.error(`[ODDS CACHE] Failed to fetch events (${res.status})`);
    return;
  }

  const events = await res.json();
  const todayPacific = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Los_Angeles",
  });

  // 🧭 Filter only today’s events (Pacific)
  const todaysEvents = events.filter((ev) => {
    const evDate = toPacificDate(ev.commence_time);
    return evDate === todayPacific;
  });

  console.log(`[ODDS CACHE] Found ${todaysEvents.length} events for ${todayPacific}`);

  const allOdds = [];
  for (const ev of todaysEvents) {
    const { id: eventId, home_team, away_team, commence_time } = ev;
    console.log(`[ODDS CACHE] Fetching player odds for ${home_team} vs ${away_team}`);
    const url = `${API_BASE}/events/${eventId}/odds?regions=us&bookmakers=draftkings&markets=player_points&oddsFormat=american&apiKey=${API_KEY}`;
    const evRes = await fetch(url);
    if (!evRes.ok) {
      console.warn(`[ODDS CACHE] Skipping ${home_team} vs ${away_team} (${evRes.status})`);
      continue;
    }

    const oddsData = await evRes.json();
    allOdds.push({ eventId, home_team, away_team, commence_time, odds: oddsData });
  }

  // ✅ Save lookup + cache file
  fs.writeFileSync(
    CACHE_FILE,
    JSON.stringify(
      {
        timestamp: Date.now(),
        date: todayPacific,
        count: allOdds.length,
        data: allOdds,
        lookup: Object.fromEntries(
          allOdds.map((ev) => [
            `${ev.home_team}|${ev.away_team}`.toLowerCase(),
            ev.eventId,
          ])
        ),
      },
      null,
      2
    )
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
