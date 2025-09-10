const BASE_URL = "http://localhost:5175/api";

export async function savePick(pick) {
  const res = await fetch(`${BASE_URL}/picks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pick)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to save pick");
  return data;
}

export async function getGames(date) {
  const res = await fetch(`${BASE_URL}/games?date=${date}`);
  return res.json();
}
