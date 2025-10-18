document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const heading = document.getElementById("games-heading");

  function localYMD(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function setHeadingTo(dateYMD, found) {
    if (!heading) return;
    const label = found ? `Games for ${dateYMD}` : "No games found";
    heading.textContent = label;
    if (container) container.setAttribute("aria-label", label);
    // Optional: reflect in tab title too
    // document.title = `PlayMaker | ${label}`;
  }

  try {
    const from = localYMD();
    const res = await fetch(`/games/next?from=${encodeURIComponent(from)}&days=30`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { found, date, games } = await res.json();

    container.innerHTML = "";
    setHeadingTo(date || from, !!found);

    if (!found || !Array.isArray(games) || games.length === 0) {
      container.innerHTML = `<p>No scheduled games in the next 30 days.</p>`;
      return;
    }

    games.forEach(game => {
      const article = document.createElement("article");
      article.className = "slate-card";

      const when = game.DateTime || game.Date || null;
      const away = game.AwayTeam || game.Visitor || "AWAY";
      const home = game.HomeTeam || game.Home || "HOME";
      const id   = game.GameID || game.Id || game.ID;

      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${when ? new Date(when).toDateString() : date}</span>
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
    setHeadingTo("Unknown", false);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
