// server/oddsCache.js
import fetch from "node-fetch";
import fs from "fs";

const CACHE_FILE = "./backend/dailyOdds.json";
const API_URL = "https://api.the-odds-api.com/v4/sports/basketball_nba/odds";
const API_KEY = process.env.ODDS_API_KEY;

export async function fetchAndCacheOdds() {
  try {
    const res = await fetch(
      `${API_URL}?apiKey=${API_KEY}&regions=us&markets=player_points&oddsFormat=american`
    );
    const data = await res.json();
    fs.writeFileSync(CACHE_FILE, JSON.stringify({
      timestamp: Date.now(),
      data
    }));
    console.log("✅ Daily odds updated");
  } catch (err) {
    console.error("❌ Failed to fetch odds:", err);
  }
}

export function getCachedOdds() {
  if (!fs.existsSync(CACHE_FILE)) return null;
  const { data } = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
  return data;
}
