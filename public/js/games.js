// public/js/games.js
document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("games");
  const heading = document.querySelector("h2");

  const setHeading = (label) => (heading.textContent = label);

  console.log("[GAME DAY INIT] Checking for games...");

  try {
    const res = await fetch("/games/today", { cache: "no-store" });
    const out = await res.json();

    console.log("[GAME DAY SET]", out);

    if (!out.found || !Array.isArray(out.games) || out.games.length === 0) {
      setHeading("No games found");
      container.innerHTML = `<p>No games scheduled within the next 30 days.</p>`;
      return;
    }

    // ✅ Show the actual date found by backend (e.g., 2025-10-21)
    setHeading(`Games for ${out.date}`);

    container.innerHTML = out.games
      .map((g) => {
        const when = new Date(g.DateTime || g.Day || out.date).toDateString();
        return `
          <article class="slate-card">
            <header><span>${when}</span></header>
            <div class="slate-match">
              <span>${g.AwayTeam}</span> @ <span>${g.HomeTeam}</span>
            </div>
            <div class="slate-actions">
              <a href="game.html?id=${g.GameID}" class="btn slate-primary">Make Picks</a>
            </div>
          </article>
        `;
      })
      .join("");
  } catch (err) {
    console.error("Game load error:", err);
    setHeading("Error loading games");
    container.innerHTML = `<p>${err.message}</p>`;
  }
});
