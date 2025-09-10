document.addEventListener("DOMContentLoaded", async () => {
  const urlParams = new URLSearchParams(window.location.search);
  const gameId = urlParams.get("id");
  const title = document.getElementById("game-title");
  const container = document.getElementById("player-lines");
  const form = document.getElementById("pick-form");

  title.textContent = `Make Picks for ${gameId.toUpperCase()}`;

  try {
    const res = await fetch("data/players.json");
    if (!res.ok) throw new Error("Failed to load players");
    const games = await res.json();

    // Find the right game's players
    const gameData = games.find(g => g.gameId === gameId);

    if (!gameData) {
      container.innerHTML = `<p class="error">No data found for this game.</p>`;
      return;
    }

    container.innerHTML = "";

    gameData.players.forEach((player) => {
      Object.entries(player.lines).forEach(([stat, value]) => {
        const fieldset = document.createElement("fieldset");
        fieldset.className = "field";

        fieldset.innerHTML = `
          <legend>${player.name} (${player.team}) — ${stat.toUpperCase()} ${value}</legend>
          <label><input type="radio" name="${player.id}-${stat}" value="over"> Over</label>
          <label><input type="radio" name="${player.id}-${stat}" value="under"> Under</label>
        `;

        container.appendChild(fieldset);
      });
    });

    form.addEventListener("submit", (e) => {
      e.preventDefault();

      const picks = [];
      gameData.players.forEach((player) => {
        Object.keys(player.lines).forEach((stat) => {
          const choice = document.querySelector(`input[name="${player.id}-${stat}"]:checked`);
          if (choice) {
            picks.push({
              player: player.name,
              team: player.team,
              stat,
              line: player.lines[stat],
              pick: choice.value,
              gameId,
            });
          }
        });
      });

      if (picks.length === 0) {
        alert("Please make at least one pick.");
        return;
      }

      // Save picks to localStorage
      const key = "playmaker:picks";
      const allPicks = JSON.parse(localStorage.getItem(key) || "[]");
      allPicks.push(...picks);
      localStorage.setItem(key, JSON.stringify(allPicks));

      alert("Picks saved!");
      window.location.href = "picks.html";
    });
  } catch (err) {
    container.innerHTML = `<p class="error">${err.message}</p>`;
  }
});
