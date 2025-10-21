// routes/props.js
// =====================================
//  Player Props Route — SportsDataIO Proxy
//  Works for both local dev and production
//  Exposed via proxy.eocyber.net/api/player-props-or-fallback/:gameId
// =====================================

import express from "express";
import fetch from "node-fetch";

const router = express.Router();

// ------------------------------
// ENV VARS (set in proxy server .env)
// ------------------------------
const SDIO_KEY   = process.env.SDIO_KEY; // required
const SDIO_BASE  = process.env.SDIO_BASE  || "https://api.sportsdata.io";
const SDIO_LEAGUE = process.env.SDIO_LEAGUE || "nba";
const FORMAT     = "json";

if (!SDIO_KEY) {
  console.error("[SDIO] Missing API key. Set SDIO_KEY in your environment.");
}

// ------------------------------
// HELPER: safe fetch wrapper
// ------------------------------
async function getJson(url) {
  const res = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": SDIO_KEY },
  });

  if (!res.ok) {
    const t = await res.text().catch(() => "");
    const err = new Error(`SDIO ${res.status} ${url}`);
    err.status = res.status;
    err.body = t;
    throw err;
  }
  return res.json();
}

// ------------------------------
// NORMALIZER: flatten varied SDIO structures
// ------------------------------
function normalizeProps(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.PlayerProps)
      ? raw.PlayerProps
      : Array.isArray(raw?.Props)
        ? raw.Props
        : [];

  const out = [];

  const read = (o, keys) => {
    for (const k of keys) {
      const v = o?.[k];
      if (v !== undefined && v !== null && String(v).trim() !== "") return v;
    }
    return null;
  };

  for (const p of arr) {
    const PlayerID = Number(read(p, ["PlayerID", "StatsPlayerID", "PlayerId", "Id"])) || 0;
    if (!PlayerID) continue;

    const FirstName = read(p, ["FirstName"]) || "";
    const LastName  = read(p, ["LastName"]) || "";
    const Name      = read(p, ["Name"]) || `${FirstName} ${LastName}`.trim() || "Unknown Player";
    const Team      = read(p, ["Team", "TeamAbbr"]) || "";
    const Position  = read(p, ["Position"]) || "";

    let StatType = String(read(p, ["StatType", "PropType", "Market"]) || "").toLowerCase();
    if (!/points|reb|assist|pra|three|block|steal|stocks|ast|reb/.test(StatType)) {
      if (/point/i.test(StatType)) StatType = "points";
      else if (/assist/i.test(StatType)) StatType = "assists";
      else if (/rebound/i.test(StatType)) StatType = "rebounds";
    }

    const Line = Number(read(p, ["Line", "Value", "OverUnder", "OverUnderPoints"]));
    if (!Number.isFinite(Line)) continue;

    out.push({ PlayerID, Name, Team, Position, StatType, Line });
  }

  return out;
}

// ------------------------------
// FETCHER: Try multiple SportsDataIO endpoints
// ------------------------------
async function fetchPropsByGame(gameId) {
  const urls = [
    `${SDIO_BASE}/v3/${SDIO_LEAGUE}/odds/${FORMAT}/PlayerPropsByGameID/${gameId}`,
    `${SDIO_BASE}/v3/${SDIO_LEAGUE}/odds/${FORMAT}/PlayerPropsByGame/${gameId}`,
  ];

  let lastErr;
  for (const u of urls) {
    try {
      const data = await getJson(u);
      const norm = normalizeProps(data);
      if (norm.length) return norm;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  return [];
}

// ------------------------------
// ROUTES
// ------------------------------

// ✅ GET /player-props-or-fallback/:gameId
router.get("/player-props-or-fallback/:gameId", async (req, res) => {
  const gameId = req.params.gameId;

  try {
    const props = await fetchPropsByGame(gameId);

    // Return empty but valid shape when no data
    if (!props.length) {
      return res.status(200).json({ Props: [] });
    }

    res.json({ Props: props });
  } catch (err) {
    if (err?.status === 404 || err?.status === 204) {
      return res.status(200).json({ Props: [] });
    }

    console.error(`[Props] Error for game ${gameId}:`, err.message || err);
    res.status(502).json({
      error: "Upstream SportsDataIO error",
      detail: String(err?.message || err),
    });
  }
});

// Aliases for backward compatibility
router.get("/player-props/:gameId", (req, res, next) => {
  req.url = `/player-props-or-fallback/${req.params.gameId}`;
  next();
});

router.get("/props/:gameId", (req, res, next) => {
  req.url = `/player-props-or-fallback/${req.params.gameId}`;
  next();
});

// ------------------------------
export default router;
