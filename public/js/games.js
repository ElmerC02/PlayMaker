document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");

  // Local YYYY-MM-DD (avoids UTC rollover)
  const localYYYYMMDD = (d = new Date()) => d.toLocaleDateString("en-CA");

  try {
    const testDate = localYYYYMMDD(); // <-- use local date instead of toISOString()

    const res = await fetch(`/games/${testDate}`); // your proxy route
    if (!res.ok) throw new Error("Failed to fetch games");

    const games = await res.json();
    container.innerHTML = "";

    if (!games.length) {
      container.innerHTML = `<p>No games scheduled for ${testDate}.</p>`;
      return;
    }

    games.forEach(game => {
      const article = document.createElement("article");
      article.className = "slate-card";
      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${new Date(game.DateTime).toDateString()}</span>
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
          <a href="game.html?id=${game.GameID}&home=${game.HomeTeam}&away=${game.AwayTeam}" class="btn slate-primary">Make Picks</a>
        </div>
      `;
      container.appendChild(article);
    });
  } catch (err) {
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});