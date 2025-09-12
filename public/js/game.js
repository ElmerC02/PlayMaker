// ===== CONFIG =====
const API = "http://23.22.82.68:5000";       // SportsDataIO proxy
const APP_API = "http://23.22.82.68:5175/api";   // Database server
const USER_ID = 1; // TODO: replace when auth is wired

// ===== UTIL =====
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const fmtTime = (dt) => (dt ? new Date(dt).toLocaleString() : "TBD");

function getQueryParam(name) {
  const m = new URLSearchParams(location.search).get(name);
  return m && m.trim() ? m.trim() : null;
}

// ===== TABS =====
function setupTabs() {
  const tabs = $$(".tabs [role=tab]");
  const panels = $$("[role=tabpanel]");
  tabs.forEach((tab) => {
    tab.addEventListener("click", (e) => {
      e.preventDefault();
      const target = tab.getAttribute("href");
      tabs.forEach((t) => {
        t.classList.toggle("is-active", t === tab);
        t.setAttribute("aria-selected", t === tab ? "true" : "false");
      });
      panels.forEach((p) => (p.hidden = "#" + p.id !== target));
      const panel = document.querySelector(target);
      if (panel) panel.focus();
    });
  });
}

// ===== GAME HEADER =====
async function loadGameHeader(game) {
  const title = $("#game-title");
  const subtitle = $(".page-header .subtitle");
  const scoreboardTeams = $$(".scoreboard .team");

  title.textContent = `${game.away} @ ${game.home}`;
  subtitle.textContent = `Tipoff: ${fmtTime(game.start_time)} • Status: ${
    game.status || "Scheduled"
  }`;

  if (scoreboardTeams[0]) {
    scoreboardTeams[0].querySelector("strong").textContent = `${game.home} (Home)`;
  }
  if (scoreboardTeams[1]) {
    scoreboardTeams[1].querySelector("strong").textContent = `${game.away} (Away)`;
  }
}

// ===== PLAYER RENDERING =====
function renderPlayerLines(players) {
  const wrap = $("#player-lines");
  if (!players.length) {
    wrap.innerHTML = `<p class="error">No players found for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  players.forEach((p) => {
    const fs = document.createElement("fieldset");
    fs.className = "field";
    const statId = `stat-${p.player_id}`;
    const lineId = `line-${p.player_id}`;
    const overId = `over-${p.player_id}`;
    const underId = `under-${p.player_id}`;

    fs.innerHTML = `
      <legend>${p.name} <span class="muted">(${p.team}${
      p.position ? " · " + p.position : ""
    })</span></legend>

      <div class="field-row">
        <label for="${statId}">Stat</label>
        <select id="${statId}" data-player-id="${p.player_id}">
          <option value="points">Points</option>
          <option value="rebounds">Rebounds</option>
          <option value="assists">Assists</option>
        </select>
      </div>

      <div class="field-row">
        <label for="${lineId}">Line</label>
        <input type="number" id="${lineId}" min="0" max="200" step="0.5" placeholder="e.g. 25.5" />
      </div>

      <div class="field-row">
        <span>Pick</span>
        <label><input type="radio" name="ou-${p.player_id}" id="${overId}" value="over" /> Over</label>
        <label><input type="radio" name="ou-${p.player_id}" id="${underId}" value="under" /> Under</label>
      </div>

      <p class="error" id="err-${p.player_id}" hidden></p>
    `;
    frag.appendChild(fs);
  });

  wrap.innerHTML = "";
  wrap.appendChild(frag);
}

// ===== SUBMIT HANDLER =====
async function submitPicks(e) {
  e.preventDefault();
  const root = $("#player-lines");
  const fieldsets = $$(".field", root);
  if (!fieldsets.length) return;

  const toSend = [];

  fieldsets.forEach((fs) => {
    const statSel = $("select[id^=stat-]", fs);
    const lineInp = $("input[id^=line-]", fs);
    const playerId = Number(statSel?.dataset.playerId || 0);
    const ou = $$("input[type=radio]", fs).find((r) => r.checked)?.value;
    const line = Number(lineInp?.value);

    const err = $(`#err-${playerId}`);
    if (!ou && !isNaN(line)) {
      if (err) {
        err.textContent = "Please choose Over or Under.";
        err.hidden = false;
      }
      return;
    }
    if (ou && Number.isFinite(line) && playerId) {
      if (err) err.hidden = true;
      toSend.push({
        user_id: USER_ID,
        game_id: window.__GAME_ID__,
        player_id: playerId,
        stat_type: statSel.value,
        line,
        over_under: ou,
      });
    }
  });

  if (!toSend.length) {
    alert("Select at least one player, choose Over/Under, and enter a line.");
    return;
  }

  for (const body of toSend) {
    console.log("Submitting pick:", body); // 👈 log what’s being sent
    try {
      const r = await fetch(`${APP_API}/api/picks`, {  // ✅ corrected endpoint
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await r.json();
      console.log("Server response:", data);

      if (!r.ok) {
        console.error("Failed to save pick:", data);
      }
    } catch (e) {
      console.error("Failed to save pick:", e);
    }
  }

  alert("Your picks were saved!");
  if (confirm("View your picks now?")) location.href = "picks.html";
}

// ===== BOOTSTRAP =====
async function boot() {
  setupTabs();

  const gameId = Number(getQueryParam("id"));
  if (!gameId) {
    $("#player-lines").textContent = "No game selected.";
    return;
  }

  try {
    const res = await fetch(`${API}/boxscore/${gameId}`);
    const boxScore = await res.json();

    if (!boxScore || !boxScore.Game) {
      $("#player-lines").innerHTML = `<p>No box score available for Game ${gameId}.</p>`;
      return;
    }

    window.__GAME_ID__ = gameId;

    const gameMeta = {
      home: boxScore.Game.HomeTeam,
      away: boxScore.Game.AwayTeam,
      start_time: boxScore.Game.DateTime,
      status: boxScore.Game.Status,
    };
    await loadGameHeader(gameMeta);

    const players = (boxScore.PlayerGames || []).map((p) => ({
      player_id: p.PlayerID,
      name: p.Name || "Unknown Player",
      team: p.Team,
      position: p.Position,
    }));

    renderPlayerLines(players);

    $("#pick-form").addEventListener("submit", submitPicks);
  } catch (err) {
    $("#player-lines").innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
    console.error("Error loading game:", err);
  }
}

// start
document.addEventListener("DOMContentLoaded", boot);
