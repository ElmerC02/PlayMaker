import "dotenv/config";
import { cacheOddsForEvents } from "./oddsCache.js";

(async () => {
  if (!process.env.ODDS_API_KEY) {
    console.error("Missing ODDS_API_KEY in env");
    process.exit(1);
  }

  try {
    await cacheOddsForEvents();
    console.log("Done.");
    process.exit(0);
  } catch (e) {
    console.error("Manual cache failed:", e);
    process.exit(1);
  }
})();
