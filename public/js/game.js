// ===== CONFIG =====
// SportsDataIO proxy — leave blank to use relative calls like /boxscore/:id from the proxy app host.
const API = "";

// Database API base (App Service). Keeping the same endpoint path shape: `${APP_API}/picks`
const APP_API = "https://api.eocyber.net/api";

// Logged-in user (prefer pm_user set by your login flow; fallback to legacy user_id)
function getUserId() {
  try {
    const u = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (u && u.id) return u.id;
  } catch {}
  const id = localStorage.getItem("user_id");
  return id || null;
}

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
  if (!tabs.length || !panels.length) return;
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
      <legend>${p.name} <span class="muted">(${p.team}${p.position ? " · " + p.position : ""})</span></legend>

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

  const userId = getUserId();
  if (!userId) {
    alert("Please log in first.");
    location.href = "login.html";
    return;
  }

  const fieldsets = [...document.querySelectorAll("#player-lines .field")];
  if (!fieldsets.length) return;

  const outgoing = [];

  for (const fs of fieldsets) {
    const statSel = fs.querySelector("select[id^=stat-]");
    const lineInp = fs.querySelector("input[id^=line-]");
    const ouRadio = [...fs.querySelectorAll('input[type="radio"]')].find(r => r.checked);

    // Only include players you actually picked (OU chosen)
    if (!ouRadio) continue;

    const playerId = Number(statSel?.dataset.playerId || 0);
    const market   = statSel?.value || "points";

    // Line can be blank; if present, accept comma or dot
    const raw = (lineInp?.value ?? "").trim();
    const parsed = raw ? parseFloat(raw.replace(',', '.')) : null;
    const hasNumericLine = Number.isFinite(parsed);

    if (!playerId) continue;

    const dir = ouRadio.value.toLowerCase();

    // Build a body that includes BOTH naming styles so either server version accepts it
    const body = {
      user_id: userId,

      // External numeric ids you have from SportsDataIO
      game_id: window.__GAME_ID__,          // legacy external numeric (keep for your rolled-back setup)
      player_id: playerId,

      // “Old” payload (your rolled-back frontend)
      stat_type: market,
      over_under: dir,
      ...(hasNumericLine ? { line: parsed } : {}),

      // “New” payload (if server expects this)
      market,
      direction: dir,
      ...(hasNumericLine ? { value: parsed } : {}),

      // Optional denormalized (harmless if server ignores)
      // player_name: ..., team_abbrev: ...
    };

    outgoing.push(body);
  }

  if (!outgoing.length) {
    alert("Pick at least one player by choosing Over or Under, then submit.");
    return;
  }

  const submitBtn = document.querySelector('#pick-form button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  let saved = 0;
  try {
    for (const body of outgoing) {
      const r = await fetch(`${APP_API}/picks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));

      if (r.ok) {
        saved++;
      } else if (r.status === 409) {
        console.warn("Duplicate pick:", data?.error || body);
      } else {
        console.error("Failed to save a pick:", r.status, data, body);
        // keep going to attempt saving others
      }
    }
  } catch (err) {
    console.error("Network error while saving picks:", err);
    alert("Network error while saving picks. Please try again.");
    return;
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }

  if (saved > 0) {
    alert(`✅ Saved ${saved} pick${saved > 1 ? "s" : ""}!`);
    if (confirm("View your picks now?")) location.href = "picks.html";
  } else {
    alert("Nothing was saved. If this persists, your server probably requires internal UUIDs—we can enable external-id support with a 5-line server patch.");
  }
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
    // Keep the SAME proxy call you had before
    const res = await fetch(`${API}/boxscore/${gameId}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const boxScore = await res.json();

    if (!boxScore || !boxScore.Game) {
      $("#player-lines").innerHTML = `<p>No box score available for Game ${gameId}.</p>`;
      return;
    }

    window.__GAME_ID__ = gameId; // external numeric id (unchanged)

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

document.addEventListener("DOMContentLoaded", boot);