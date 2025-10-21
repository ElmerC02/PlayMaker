// routes/props.js
import express from "express";
import fetch from "node-fetch";
import { getCachedOdds } from "../backend/oddsCache.js";

const router = express.Router();

router.get("/player-props-or-fallback/:gameId", async (req, res) => {
  const gameId = req.params.gameId;
  const cache = getCachedOdds();

  if (cache) {
    // Try to find this game's props in cache
    const cachedGame = cache.find(
      (e) => e.sport_key === "basketball_nba" && e.id === gameId
    );

    if (cachedGame) {
      console.log(`[CACHE HIT] Player props for ${gameId}`);
      return res.json(cachedGame);
    }
  }

  // Otherwise fallback to live fetch (only if missing)
  console.log(`[CACHE MISS] Fetching live props for ${gameId}`);
  try {
    const url = `https://api.the-odds-api.com/v4/sports/basketball_nba/events/${gameId}/odds?regions=us&markets=player_points&oddsFormat=american&apiKey=${process.env.ODDS_API_KEY}`;
    const response = await fetch(url);
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    console.error("❌ Failed to fetch live odds:", err);
    res.status(500).json({ error: "Failed to fetch player props" });
  }
});

export default router;
