document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const BASE_URL = IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net";

  try {
    const res = await fetch(`${BASE_URL}/games/tomorrow`);
    if (!res.ok) throw new Error(`Failed to fetch games (HTTP ${res.status})`);

    const out = await res.json();
    const games = Array.isArray(out.games) ? out.games : [];
    container.innerHTML = "";

    if (!out.found || !games.length) {
      container.innerHTML = `<p>No scheduled games in the next 30 days.</p>`;
      return;
    }

    games.forEach((game) => {
      const article = document.createElement("article");
      article.className = "slate-card";

      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${new Date(game.DateTime || out.date).toDateString()}</span>
        </header>
        <div class="slate-match">
          <div class="team">
            <img src="assets/img/${game.AwayTeam.toLowerCase()}.svg" alt="${game.AwayTeam}"
                 onerror="this.src='assets/img/${game.AwayTeam.toLowerCase()}.png';">
            <span class="abbr">${game.AwayTeam}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="assets/img/${game.HomeTeam.toLowerCase()}.svg" alt="${game.HomeTeam}"
                 onerror="this.src='assets/img/${game.HomeTeam.toLowerCase()}.png';">
            <span class="abbr">${game.HomeTeam}</span>
          </div>
        </div>
        <div class="slate-actions">
          <a href="game.html?id=${encodeURIComponent(game.GameID)}&home=${encodeURIComponent(
        game.HomeTeam
      )}&away=${encodeURIComponent(game.AwayTeam)}" 
             class="btn slate-primary">Make Picks</a>
        </div>
      `;

      container.appendChild(article);
    });
  } catch (err) {
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
