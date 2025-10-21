// backend/oddsCache.js
import fetch from "node-fetch";
import fs from "fs";

const CACHE_FILE = "./backend/dailyOdds.json";
const ODDS_BASE = "https://api.the-odds-api.com/v4";
const SPORT_KEY = "basketball_nba";
const API_KEY = process.env.ODDS_API_KEY;

// --- Helper: fetch JSON safely ---
async function safeFetch(url) {
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`[OddsAPI] ${res.status} → ${url}`);
    return null;
  }
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// --- Core: fetch all events + player odds ---
export async function fetchAndCacheOdds() {
  try {
    console.log("[ODDS CACHE] Fetching all NBA events...");
    const eventsUrl = `${ODDS_BASE}/sports/${SPORT_KEY}/events?apiKey=${API_KEY}`;
    const events = await safeFetch(eventsUrl);
    if (!events || !Array.isArray(events) || !events.length) {
      throw new Error("No events found from Odds API");
    }

    const results = [];

    for (const ev of events) {
      const eventId = ev.id;
      console.log(`[ODDS CACHE] Fetching player odds for ${ev.home_team} vs ${ev.away_team}`);

      const oddsUrl = `${ODDS_BASE}/sports/${SPORT_KEY}/events/${eventId}/odds?apiKey=${API_KEY}&regions=us&markets=player_points&oddsFormat=american`;
      const eventData = await safeFetch(oddsUrl);
      if (!eventData || !eventData.bookmakers) continue;

      // Find Bovada only
      const draftkings = eventData.bookmakers.find((b) => b.key === "draftkings");
      if (!draftkings) continue;

      const playerPoints = draftkings.markets
        .filter((m) => m.key === "player_points")
        .flatMap((m) =>
          m.outcomes.map((o) => ({
            player: o.description || o.name,
            line: o.point,
            price: o.price,
          }))
        );

      results.push({
        event_id: eventId,
        home_team: ev.home_team,
        away_team: ev.away_team,
        bookmaker: "draftkings",
        player_points: playerPoints,
      });
    }

    // --- Save to cache file ---
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ timestamp: Date.now(), data: results }, null, 2)
    );

    console.log(`✅ Cached ${results.length} events with player props`);
  } catch (err) {
    console.error("❌ Failed to fetch odds:", err);
  }
}

// --- Accessor: read from cache ---
export function getCachedOdds() {
  if (!fs.existsSync(CACHE_FILE)) return null;
  try {
    const { data } = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    return data;
  } catch {
    return null;
  }
}
