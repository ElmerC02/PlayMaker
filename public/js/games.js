document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const heading = document.getElementById("games-heading");

  // Helper for heading and accessibility
  function setHeadingTo(dateYMD, found) {
    if (!heading) return;
    const label = found ? `Games for ${dateYMD}` : "No games found";
    heading.textContent = label;
    if (container) container.setAttribute("aria-label", label);
  }

  // Format today's date in YYYY-MM-DD
  function todayYMD() {
    return new Date().toISOString().split("T")[0];
  }

  try {
    // 1️⃣ Ask the backend to find the next date (up to 30 days ahead) that has games
    const from = todayYMD();
    const nextRes = await fetch(`/games/next?from=${encodeURIComponent(from)}&days=30`, {
      cache: "no-store"
    });
    if (!nextRes.ok) throw new Error(`Failed to fetch next games (HTTP ${nextRes.status})`);

    const { found, date, games } = await nextRes.json();

    // 2️⃣ Handle no games within 30 days
    if (!found || !Array.isArray(games) || games.length === 0) {
      setHeadingTo(from, false);
      container.innerHTML = `<p>No scheduled games in the next 30 days.</p>`;
      return;
    }

    // 3️⃣ Display games for the found date
    setHeadingTo(date, true);
    container.innerHTML = "";

    games.forEach((game) => {
      const article = document.createElement("article");
      article.className = "slate-card";

      const when = game.DateTime || game.Date || date;
      const away = game.AwayTeam || game.Visitor || "AWAY";
      const home = game.HomeTeam || game.Home || "HOME";
      const id = game.GameID || game.Id || game.ID;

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
    console.error(err);
    setHeadingTo("Unknown", false);
    container.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
