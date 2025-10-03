// routes/props.js
import express from "express";
import fetch from "node-fetch";

const router = express.Router();

// ENV you should already have configured for other SDIO routes
const SDIO_KEY = process.env.SDIO_KEY;                // required
const SDIO_BASE = process.env.SDIO_BASE || "https://api.sportsdata.io";
const LEAGUE = process.env.SDIO_LEAGUE || "nba";      // adjust if needed
const FORMAT = "json";

// Simple fetch that throws on !ok
async function getJson(url) {
  const res = await fetch(url, { headers: { "Ocp-Apim-Subscription-Key": SDIO_KEY } });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    const err = new Error(`SDIO ${res.status} ${url}`);
    err.status = res.status;
    err.body = t;
    throw err;
  }
  return res.json();
}

// Normalize various SDIO shapes into:
// [{ PlayerID, Name, Team, Position, StatType, Line }, ...]
function normalizeProps(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.PlayerProps) ? raw.PlayerProps
    : Array.isArray(raw?.Props) ? raw.Props
    : [];

  const out = [];

  const read = (o, keys) => {
    for (const k of keys) {
      if (o?.[k] !== undefined && o?.[k] !== null && String(o[k]).trim() !== "") return o[k];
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

    let StatType = (String(read(p, ["StatType", "PropType", "Market"]) || "").toLowerCase());
    if (!/points|reb|assist|pra|three|block|steal|stocks|ast|reb/.test(StatType)) {
      if (/point/i.test(StatType)) StatType = "points";
      else if (/assist/i.test(StatType)) StatType = "assists";
      else if (/rebound/i.test(StatType)) StatType = "rebounds";
    }

    const n = Number(read(p, ["Line", "Value", "OverUnder", "OverUnderPoints"]));
    if (!Number.isFinite(n)) continue;

    out.push({ PlayerID, Name, Team, Position, StatType, Line: n });
  }
  return out;
}

// Tries multiple SDIO endpoints for props by GameID
async function fetchPropsByGame(gameId) {
  const urls = [
    // Odds API – PlayerProps by Game
    `${SDIO_BASE}/v3/${LEAGUE}/odds/${FORMAT}/PlayerPropsByGameID/${gameId}`,
    // Alternate (some subscriptions expose combined props)
    `${SDIO_BASE}/v3/${LEAGUE}/odds/${FORMAT}/PlayerPropsByGame/${gameId}`,
  ];

  let lastErr;
  for (const u of urls) {
    try {
      const j = await getJson(u);
      const norm = normalizeProps(j);
      if (norm.length) return norm;
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  return [];
}

// GET /player-props-or-fallback/:gameId
router.get("/player-props-or-fallback/:gameId", async (req, res) => {
  const gameId = req.params.gameId;
  try {
    const props = await fetchPropsByGame(gameId);
    if (!props.length) {
      // “best effort” empty but 200, so the client can show “no props yet” without crashing
      return res.status(200).json({ Props: [] });
    }
    res.json({ Props: props });
  } catch (err) {
    // if SDIO says 404 or 204, still respond 200 with empty list
    if (err?.status === 404 || err?.status === 204) {
      return res.status(200).json({ Props: [] });
    }
    console.error("player-props error:", err);
    res.status(502).json({ error: "Upstream props error", detail: String(err?.message || err) });
  }
});

// Backwards-compat aliases (so your client can try any of these)
router.get("/player-props/:gameId", async (req, res) => {
  req.url = `/player-props-or-fallback/${req.params.gameId}`;
  router.handle(req, res);
});
router.get("/props/:gameId", async (req, res) => {
  req.url = `/player-props-or-fallback/${req.params.gameId}`;
  router.handle(req, res);
});

export default router;
