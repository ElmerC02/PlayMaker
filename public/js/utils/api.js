// ===== PlayMaker API Layer =====

// Use your deployed Azure endpoint — adjust if needed
// Example: https://proxy.eocyber.net  (no /api unless your routes include it)
const BASE_URL = "https://proxy.eocyber.net";  

// Save a pick to backend
export async function savePick(pick) {
  const res = await fetch(`${BASE_URL}/api/picks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pick),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to save pick");
  return data;
}

// Get all games for a specific date (YYYY-MM-DD)
export async function getGames(date) {
  const res = await fetch(`${BASE_URL}/games/${date}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to fetch games for ${date}`);
  return res.json();
}

// Find next date that has scheduled games (up to 30 days ahead)
export async function getNextGames(fromDate = new Date().toISOString().split("T")[0]) {
  const res = await fetch(`${BASE_URL}/games/next?from=${encodeURIComponent(fromDate)}&days=30`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to fetch next games (HTTP ${res.status})`);
  return res.json();
}
