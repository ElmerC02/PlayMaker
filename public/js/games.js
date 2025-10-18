document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const heading = document.getElementById("games-heading");

  function setHeadingTo(dateYMD, found) {
    if (!heading) return;
    const label = found ? `Games for ${dateYMD}` : "No games found";
    heading.textContent = label;
    if (container) container.setAttribute("aria-label", label);
  }

  try {
    // Use today’s date or pick any date like "2024-12-25"
    const testDate = new Date().toISOString().split("T")[0];
    const res = await fetch(`/games/${testDate}`);
    if (!res.ok) throw new Error("Failed to fetch games");

    const games = await res.json();
    container.innerHTML = "";

    const found = Array.isArray(games) && games.length > 0;
    setHeadingTo(testDate, found);

    if (!found) {
      container.innerHTML = `<p>No scheduled games found for ${testDate}.</p>`;
      return;
    }

    games.forEach((game) => {
      const article = document.createElement("article");
      article.className = "slate-card";

      const when = game.DateTime || game.Date || null;
      const away = game.AwayTeam || game.Visitor || "AWAY";
      const home = game.HomeTeam || game.Home || "HOME";
      const id = game.GameID || game.Id || game.ID;

      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${when ? new Date(when).toDateString() : testDate}</span>
        </header>
        <div class="slate-match">
          <div class="team">
            <img src="assets/img/${String(away).toLowerCase()}.svg" alt="${away}"
                 onerror="this.src='assets/img/${String(away).toLowerCase()}.png';">
            <span class="abbr">${away}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="assets/img/${String(home).toLowerCase()}.svg" alt="${home}"
                 onerror="this.src='assets/img/${String(home).toLowerCase()}.png';">
            <span class="abbr">${home}</span>
          </div>
        </div>
        <div class="slate-actions">
          <a href="game.html?id=${encodeURIComponent(id)}&home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}"
             class="btn slate-primary">Make Picks</a>
        </div>
      `;
      container.appendChild(article);
    });
  } catch (err) {
    console.error(err);
    setHeadingTo("Unknown", false);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
