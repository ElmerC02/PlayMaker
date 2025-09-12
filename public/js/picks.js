// Load games into the select
async function loadGames() {
  try {
    const res = await fetch("http://23.22.82.68:5175/api/games?date=2025-09-07");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const games = await res.json();

    const gameSelect = document.getElementById("game");
    gameSelect.innerHTML = ""; // clear old options

    games.forEach((g) => {
      const opt = document.createElement("option");
      opt.value = g.game_id;
      opt.textContent = `${g.away} @ ${g.home} (${g.start_time})`;
      gameSelect.appendChild(opt);
    });
  } catch (err) {
    console.error("Failed to load games:", err);
    alert("❌ Could not load games. Please try again later.");
  }
}

// Handle pick submission
document.getElementById("picks-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const userId = localStorage.getItem("user_id");
  if (!userId) {
    alert("⚠️ You must be logged in to make picks.");
    window.location.href = "login.html";
    return;
  }

  const body = {
    user_id: Number(userId),
    game_id: document.getElementById("game").value,
    player_id: document.getElementById("player").value,
    stat_type: document.getElementById("stat_type").value,
    line: Number(document.getElementById("line").value),
    over_under: document.querySelector("input[name=over_under]:checked").value,
  };

  try {
    const res = await fetch("http://23.22.82.68:5175/api/picks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (res.ok && data.ok) {
      alert("✅ Pick saved! ID: " + data.pick_id);
      await loadUserPicks(); // refresh picks after saving
    } else {
      alert("❌ Error: " + (data.error || "Unknown error"));
    }
  } catch (err) {
    console.error("Submit pick error:", err);
    alert("❌ Network error");
  }
});

// Load user's saved picks
async function loadUserPicks() {
  const userId = localStorage.getItem("user_id");
  if (!userId) return;

  try {
    const res = await fetch(`http://23.22.82.68:5175/api/picks/${userId}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const picks = await res.json();

    const list = document.getElementById("user-picks");
    list.innerHTML = ""; // clear

    if (picks.length === 0) {
      list.innerHTML = "<li>No picks yet.</li>";
      return;
    }

    picks.forEach((p) => {
      const li = document.createElement("li");
      li.textContent = `Game ${p.game_id} | Player ${p.player_id} | ${p.stat_type} ${p.over_under} ${p.line}`;
      list.appendChild(li);
    });
  } catch (err) {
    console.error("Failed to load user picks:", err);
  }
}

// Run on page load
document.addEventListener("DOMContentLoaded", () => {
  loadGames();
  loadUserPicks();
});
