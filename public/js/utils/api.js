// ===== PlayMaker API Layer =====
// Auto-switch between local and production endpoints

const IS_LOCAL =
  location.hostname === "localhost" || location.hostname === "127.0.0.1";

// Proxy handles SportsData/game data routes
const PROXY_BASE = window.PlayMakerConfig?.API_BASE_DATA ||
  (IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net");

// API handles database/user data routes
const API_BASE = window.PlayMakerConfig?.API_BASE_DB ||
  (IS_LOCAL ? "http://localhost:5000" : "https://api.eocyber.net");

// ============================
// PICKS (DB/API SERVER)
// ============================

/** Save a pick to backend database */
export async function savePick(pick) {
  const res = await fetch(`${API_BASE}/api/picks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pick),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to save pick");
  return data;
}

// ============================
// GAMES (PROXY SERVER)
// ============================

/** Get all games for a specific date (YYYY-MM-DD) */
export async function getGames(date) {
  const res = await fetch(`${PROXY_BASE}/games/${date}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to fetch games for ${date}`);
  return res.json();
}

/** Find next date that has scheduled games (up to 30 days ahead) */
export async function getNextGames(fromDate = new Date().toISOString().split("T")[0]) {
  const res = await fetch(
    `${PROXY_BASE}/games/next?from=${encodeURIComponent(fromDate)}&days=30`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Failed to fetch next games (HTTP ${res.status})`);
  return res.json();
}
