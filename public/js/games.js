// public/js/games.js
document.addEventListener("DOMContentLoaded", async () => {
  const DATA = window.API_BASE_DATA || "https://proxy.eocyber.net"; // SportsDataIO proxy
  const container = document.getElementById("games");

  // Use today's date (YYYY-MM-DD). Change if you want to test a specific day.
  // const date = new Date().toISOString().slice(0, 10);
  const date = "2024-12-25"; // <- optional fixed test date (YYYY-MM-DD)

  try {
    // Your proxy route must expose /games/:date and return SportsDataIO-style objects
    const url = `${DATA}/games/${encodeURIComponent(date)}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Failed to fetch games (HTTP ${res.status})`);

    const games = await res.json();
    container.innerHTML = "";

    if (!Array.isArray(games) || games.length === 0) {
      container.innerHTML = `<p>No games scheduled for ${date}.</p>`;
      return;
    }

    for (const game of games) {
      // SportsDataIO fields (keep using the numeric external id)
      const gameId = game.GameID;           // numeric
      const away   = game.AwayTeam || "";
      const home   = game.HomeTeam || "";
      const when   = game.DateTime ? new Date(game.DateTime).toLocaleString() : date;

      const article = document.createElement("article");
      article.className = "slate-card";
      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${when}</span>
        </header>

        <div class="slate-match">
          <div class="team">
            <img src="assets/img/${away.toLowerCase()}.svg" alt="${away}"
                 onerror="this.onerror=null;this.src='assets/img/${away.toLowerCase()}.png';">
            <span class="abbr">${away}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="assets/img/${home.toLowerCase()}.svg" alt="${home}"
                 onerror="this.onerror=null;this.src='assets/img/${home.toLowerCase()}.png';">
            <span class="abbr">${home}</span>
          </div>
        </div>

        <div class="slate-actions">
          <!-- Pass NUMERIC id to the detail page -->
          // you already have date in scope there
          <a href="game.html?id=${encodeURIComponent(game.GameID)}&date=${encodeURIComponent(date)}" class="btn slate-primary">Make Picks</a>
        </div>
      `;

      container.appendChild(article);
    }
  } catch (err) {
    console.error(err);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});