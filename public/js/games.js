// js/games.js
document.addEventListener("DOMContentLoaded", async () => {
  const API = (typeof window !== "undefined" && window.API_BASE) ? window.API_BASE : "https://api.eocyber.net";
  const container = document.getElementById("games");

  // pick a date: use today by default (YYYY-MM-DD)
  // const date = new Date().toISOString().slice(0, 10); // e.g., 2025-09-30
  const date = "2024-12-25"; // <-- uncomment for a fixed test date

  try {
    // New API: /api/games?date=YYYY-MM-DD returns [{ game_id, game_date, start_time, home, away, status }]
    const res = await fetch(`${API}/api/games?date=${encodeURIComponent(date)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Failed to fetch games (HTTP ${res.status})`);

    const games = await res.json();
    container.innerHTML = "";

    if (!Array.isArray(games) || games.length === 0) {
      container.innerHTML = `<p>No games scheduled for ${date}.</p>`;
      return;
    }

    for (const g of games) {
      // Prefer new fields; fall back to legacy names if present
      const gameIdUuid = g.game_id || g.id || g.GameID; // your API gives game_id (uuid)
      const homeAbbr   = g.home || g.HomeTeam || "";
      const awayAbbr   = g.away || g.AwayTeam || "";
      const startIso   = g.start_time || g.DateTime || null;
      const when = startIso ? new Date(startIso).toLocaleString() : (g.game_date || date);

      const article = document.createElement("article");
      article.className = "slate-card";
      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${when}</span>
          ${g.status ? `<span class="badge">${g.status}</span>` : ""}
        </header>

        <div class="slate-match">
          <div class="team">
            <img src="assets/img/${String(awayAbbr).toLowerCase()}.svg" alt="${awayAbbr}"
                 onerror="this.onerror=null;this.src='assets/img/${String(awayAbbr).toLowerCase()}.png';">
            <span class="abbr">${awayAbbr}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="assets/img/${String(homeAbbr).toLowerCase()}.svg" alt="${homeAbbr}"
                 onerror="this.onerror=null;this.src='assets/img/${String(homeAbbr).toLowerCase()}.png';">
            <span class="abbr">${homeAbbr}</span>
          </div>
        </div>

        <div class="slate-actions">
          <a href="game.html?gameId=${encodeURIComponent(gameIdUuid)}" class="btn slate-primary">Make Picks</a>
        </div>
      `;
      container.appendChild(article);
    }
  } catch (err) {
    console.error(err);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
