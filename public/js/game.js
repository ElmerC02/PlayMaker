// js/game.js  — wired to your Postgres API

// ===== CONFIG =====
const API = (typeof window !== "undefined" && window.API_BASE)
  ? window.API_BASE
  : "https://api.eocyber.net"; // fallback

// ===== UTIL =====
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const fmtTime = (dt) => (dt ? new Date(dt).toLocaleString() : "TBD");
const getQueryParam = (name) => {
  const v = new URLSearchParams(location.search).get(name);
  return v && v.trim() ? v.trim() : null;
};

// Tabs (you already had this)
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

// ===== HEADER (optional pretties) =====
function loadGameHeaderFromPlayers(players) {
  if (!players || !players.length) return;
  // Just show teams from the first player's team code
  const title = $("#game-title");
  const subtitle = $(".page-header .subtitle") || $(".subtitle");
  // We don't have game meta here; keep it minimal
  if (title) title.textContent = "Game";
  if (subtitle) subtitle.textContent = "Tipoff: TBD • Status: Scheduled";
  const teams = $$(".scoreboard .team");
  if (teams[0]) teams[0].querySelector("strong").textContent = "Home Team";
  if (teams[1]) teams[1].querySelector("strong").textContent = "Away Team";
}

// ===== PLAYER UI =====
function renderPlayerLines(players) {
  const wrap = $("#player-lines");
  if (!players?.length) {
    wrap.innerHTML = `<p class="error">No players found for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  players.forEach((p) => {
    // IDs from API are UUID strings — keep them as-is
    const playerId = p.player_id || p.id;

    const fs = document.createElement("fieldset");
    fs.className = "field";

    const statId  = `stat-${playerId}`;
    const lineId  = `line-${playerId}`;
    const overId  = `over-${playerId}`;
    const underId = `under-${playerId}`;

    const fullName = p.name || [p.first_name, p.last_name].filter(Boolean).join(" ");
    const teamAbbr = p.team || p.team_abbrev || p.abbrev || "";
    const pos = p.position ? ` · ${p.position}` : "";

    fs.innerHTML = `
      <legend>${fullName} <span class="muted">(${teamAbbr}${pos})</span></legend>

      <div class="field-row">
        <label for="${statId}">Stat</label>
        <select id="${statId}" data-player-id="${playerId}">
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
        <label><input type="radio" name="ou-${playerId}" id="${overId}" value="over" /> Over</label>
        <label><input type="radio" name="ou-${playerId}" id="${underId}" value="under" /> Under</label>
      </div>

      <p class="error" id="err-${playerId}" hidden></p>
    `;
    frag.appendChild(fs);
  });

  wrap.innerHTML = "";
  wrap.appendChild(frag);
}

// ===== SUBMIT HANDLER =====
async function submitPicks(e) {
  e.preventDefault();

  const user = JSON.parse(localStorage.getItem("pm_user") || "null");
  if (!user?.id) {
    alert("Please log in first.");
    location.href = "login.html";
    return;
  }

  const gameId = window.__GAME_ID__; // set during boot
  if (!gameId) {
    alert("Missing game id.");
    return;
  }

  const root = $("#player-lines");
  const fieldsets = $$(".field", root);
  if (!fieldsets.length) return;

  const outgoing = [];

  fieldsets.forEach((fs) => {
    const statSel = $("select[id^=stat-]", fs);
    const lineInp = $("input[id^=line-]", fs);
    const playerId = String(statSel?.dataset.playerId || "");
    const ou = $$("input[type=radio]", fs).find((r) => r.checked)?.value;
    const line = Number(lineInp?.value);

    const err = $(`#err-${playerId}`);
    const market = statSel?.value || "points";

    // validate
    if (!playerId || !market || !Number.isFinite(line) || !ou) {
      if (err) {
        err.textContent = !ou
          ? "Please choose Over or Under."
          : "Please enter a numeric line.";
        err.hidden = false;
      }
      return;
    }

    if (err) err.hidden = true;

    outgoing.push({
      user_id: user.id,
      game_id: gameId,          // UUID string
      player_id: playerId,      // UUID string
      market,                   // e.g., "points"
      value: line,              // number
      direction: ou.toLowerCase() // "over" | "under"
    });
  });

  if (!outgoing.length) {
    alert("Select at least one player, choose Over/Under, and enter a line.");
    return;
  }

  // POST each pick (simple loop)
  for (const body of outgoing) {
    try {
      const r = await fetch(`${API}/api/picks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      let data = null;
      try { data = await r.json(); } catch {}
      if (!(r.status === 201 && data?.ok)) {
        console.error("Failed to save pick:", r.status, data);
        alert(data?.error || `Failed to save pick (HTTP ${r.status}).`);
        return; // stop at first failure
      }
    } catch (e) {
      console.error("Failed to save pick:", e);
      alert("Network error while saving pick.");
      return;
    }
  }

  alert("✅ Your picks were saved!");
  if (confirm("View your picks now?")) location.href = "picks.html";
}

// ===== BOOTSTRAP =====
async function boot() {
  setupTabs();

  // Support both old (?id=) and new (?gameId=) params
  const gameId = getQueryParam("gameId") || getQueryParam("id");
  if (!gameId) {
    $("#player-lines").textContent = "No game selected. Open via games list.";
    return;
  }
  window.__GAME_ID__ = gameId;

  // Load from your DB API
  try {
    const res = await fetch(`${API}/api/players?gameId=${encodeURIComponent(gameId)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const players = await res.json();

    loadGameHeaderFromPlayers(players);
    renderPlayerLines(players);

    $("#pick-form").addEventListener("submit", submitPicks);
  } catch (err) {
    $("#player-lines").innerHTML = `<p class="error">Error loading players: ${err.message}</p>`;
    console.error("Error loading players:", err);
  }
}

document.addEventListener("DOMContentLoaded", boot);
