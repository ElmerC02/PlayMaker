document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("active-picks");

  try {
    const res = await fetch("data/players.json");
    if (!res.ok) throw new Error("Failed to load players");
    const players = await res.json();

    container.innerHTML = ""; // clear placeholder

    players.forEach((player) => {
      // For each stat line
      Object.entries(player.lines).forEach(([stat, value]) => {
        const fieldset = document.createElement("fieldset");
        fieldset.className = "field";

        fieldset.innerHTML = `
          <legend>${player.name} (${player.team}) — ${stat.toUpperCase()} ${value}</legend>
          <label><input type="radio" name="${player.id}-${stat}" value="over"> Over</label>
          <label><input type="radio" name="${player.id}-${stat}" value="under"> Under</label>
          <p class="error" id="${player.id}-${stat}-error" hidden></p>
        `;

        container.appendChild(fieldset);
      });
    });

    // Add submit/reset actions
    const form = document.getElementById("pick-form");
    form.addEventListener("submit", (e) => {
      e.preventDefault();

      let valid = true;

      players.forEach((player) => {
        Object.keys(player.lines).forEach((stat) => {
          const radios = document.querySelectorAll(`input[name="${player.id}-${stat}"]`);
          const picked = Array.from(radios).some(r => r.checked);
          const err = document.getElementById(`${player.id}-${stat}-error`);
          if (!picked) {
            err.textContent = "Please select Over or Under.";
            err.hidden = false;
            valid = false;
          } else {
            err.hidden = true;
          }
        });
      });

      if (valid) {
        alert("Picks submitted! (dummy placeholder)");
      }
    });

  } catch (err) {
    container.innerHTML = `<p class="error">Error loading players: ${err.message}</p>`;
  }
});
