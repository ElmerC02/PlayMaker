document.addEventListener("DOMContentLoaded", async () => {
  const gamesContainer = document.getElementById("games");

  try {
    const res = await fetch("data/games.json");
    if (!res.ok) throw new Error("Failed to load dummy games");
    const games = await res.json();

    // Clear old content
    gamesContainer.innerHTML = "";

    games.forEach((game) => {
      const card = document.createElement("article");
      card.className = "slate-card";

      card.innerHTML = `
        <header class="slate-head">
          <span class="slate-date">${new Date(game.date).toLocaleDateString()}</span>
        </header>
        <div class="slate-match">
          <div class="team">
            <img src="${game.away.logo}" alt="${game.away.team}"
                 onerror="this.src='assets/img/placeholder.svg';">
            <span class="abbr">${game.away.team}</span>
          </div>
          <span class="at">AT</span>
          <div class="team">
            <img src="${game.home.logo}" alt="${game.home.team}"
                 onerror="this.src='assets/img/placeholder.svg';">
            <span class="abbr">${game.home.team}</span>
          </div>
        </div>
        <div class="slate-actions">
          <a href="game.html?id=${game.id}" class="btn slate-primary">Make Picks</a>
        </div>
      `;

      gamesContainer.appendChild(card);
    });
  } catch (err) {
    gamesContainer.innerHTML = `<p class="error">Error loading games: ${err.message}</p>`;
  }
});
