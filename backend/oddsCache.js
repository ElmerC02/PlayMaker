// backend/oddsCache.js
import fetch from "node-fetch";
import fs from "fs";
import path from "path";

const CACHE_FILE = path.resolve("./backend/dailyOdds.json");
const API_BASE = "https://api.the-odds-api.com/v4/sports/basketball_nba";
const API_KEY = process.env.ODDS_API_KEY;

/**
 * Fetch only today's games from Odds API and cache player_points props
 */
export async function fetchAndCacheOdds() {
  try {
    console.log("[ODDS CACHE] Fetching today's NBA events...");

    // 1️⃣ Get today's date (UTC -> ISO)
    const today = new Date().toISOString().split("T")[0];

    // 2️⃣ Fetch only events happening today
    const eventsRes = await fetch(
      `${API_BASE}/events?apiKey=${API_KEY}&dateFormat=iso&daysFrom=0`
    );
    const events = await eventsRes.json();

    if (!Array.isArray(events) || !events.length) {
      console.warn("[ODDS CACHE] No events found for today");
      return;
    }

    const allOdds = [];

    // 3️⃣ Loop through each event and get player_points odds (only Bovada)
    for (const event of events) {
      const { home_team, away_team, id: eventId } = event;
      console.log(`[ODDS CACHE] Fetching player odds for ${home_team} vs ${away_team}`);

      const oddsUrl = `${API_BASE}/events/${eventId}/odds?regions=us&markets=player_points&oddsFormat=american&bookmakers=bovada&apiKey=${API_KEY}`;
      const oddsRes = await fetch(oddsUrl);

      if (!oddsRes.ok) {
        console.warn(`[ODDS CACHE] Skipping ${home_team} vs ${away_team} (${oddsRes.status})`);
        continue;
      }

      const oddsData = await oddsRes.json();
      allOdds.push({ eventId, home_team, away_team, odds: oddsData });
    }

    // 4️⃣ Write cache file
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({
        timestamp: Date.now(),
        date: today,
        events: allOdds,
      }, null, 2)
    );

    console.log(`✅ Cached ${allOdds.length} games with player props for ${today}`);
  } catch (err) {
    console.error("❌ Failed to fetch odds:", err);
  }
}

/**
 * Read from cache
 */
export function getCachedOdds() {
  if (!fs.existsSync(CACHE_FILE)) return null;
  const raw = fs.readFileSync(CACHE_FILE, "utf8");
  try {
    const json = JSON.parse(raw);
    return json.events || [];
  } catch {
    return null;
  }
}
