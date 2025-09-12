// Load games into the select
async function loadGames() {
  const res = await fetch("http://23.22.82.68:5175/api/games?date=2025-09-07");
  const games = await res.json();
  const gameSelect = document.getElementById("game");
  games.forEach(g => {
    const opt = document.createElement("option");
    opt.value = g.game_id;
    opt.textContent = `${g.away} @ ${g.home} (${g.start_time})`;
    gameSelect.appendChild(opt);
  });
}

// Handle pick submission
document.getElementById("picks-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const body = {
    user_id: 1, // temp hardcoded user
    game_id: document.getElementById("game").value,
    player_id: document.getElementById("player").value,
    stat_type: document.getElementById("stat_type").value,
    line: Number(document.getElementById("line").value),
    over_under: document.querySelector("input[name=over_under]:checked").value
  };

  try {
    const res = await fetch("http://23.22.82.68:5175/api/picks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    const data = await res.json();
    if (data.ok) {
      alert("✅ Pick saved! ID: " + data.pick_id);
    } else {
      alert("❌ Error: " + data.error);
    }
  } catch (err) {
    console.error(err);
    alert("❌ Network error");
  }
});

// Run on page load
document.addEventListener("DOMContentLoaded", loadGames);
