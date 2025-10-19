document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const heading = document.getElementById("games-heading");

  const setHeadingTo = (dateYMD, found) => {
    if (!heading) return;
    const label = found ? `Games for ${dateYMD}` : "No games found";
    heading.textContent = label;
    if (container) container.setAttribute("aria-label", label);
  };

  console.log("[GAME DAY INIT] Checking for games...");

  try {
    const res = await fetch("/games/today", { cache: "no-store" });
    if (!res.ok) throw new Error(`Failed (HTTP ${res.status})`);

    const { found, date, games } = await res.json();
    console.log("[GAME DAY SET]", found ? `Next game day found: ${date}` : "None found");

    if (!found || !Array.isArray(games) || games.length === 0) {
      setHeadingTo("N/A", false);
      container.innerHTML = `<p>No scheduled games in the next 30 days.</p>`;
      return;
    }

    // ✅ Use the actual date returned by server (e.g. 2025-10-21)
    setHeadingTo(date, true);
    container.innerHTML = "";

    games.forEach((game) => {
      const when = game.DateTime || game.Day || date;
      const away = game.AwayTeam || "AWAY";
      const home = game.HomeTeam || "HOME";
      const id = game.GameID || game.Id || game.ID;

      const article = document.createElement("article");
      article.className = "slate-card";
      article.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${new Date(when).toDateString()}</span>
        </header>
        <div class="slate-match">
          <div class="team">
            <img src="assets/img/${away.toLowerCase()}.svg" alt="${away}"
                 onerror="this.src='assets/img/${away.toLowerCase()}.png';">
            <span class="abbr">${away}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="assets/img/${home.toLowerCase()}.svg" alt="${home}"
                 onerror="this.src='assets/img/${home.toLowerCase()}.png';">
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
    console.error("Game load failed:", err);
    setHeadingTo("Unknown", false);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
