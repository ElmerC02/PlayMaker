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

function safeUpper(s) {
  return String(s || "").toUpperCase();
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
function isUUID(s){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s||""));
}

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
    if (!ouRadio) continue; // only save the ones the user picked

    // external ids (numbers from SportsDataIO)
    const gameExternal = window.__GAME_ID__;
    const playerExternal = Number(statSel?.dataset.playerId || 0);

    // optional line (accept comma)
    const raw = (lineInp?.value ?? "").trim();
    const parsed = raw ? parseFloat(raw.replace(',', '.')) : null;
    const hasNumericLine = Number.isFinite(parsed);

    const dir = String(ouRadio.value).toLowerCase();
    const market = statSel?.value || "points";

    // Build body:
    const body = {
      user_id: userId,
      // always include external numeric ids
      game_external_id: Number(gameExternal),
      player_external_id: Number(playerExternal),

      // include internal UUIDs *only if* they look like UUIDs
      ...(isUUID(gameExternal) ? { game_id: gameExternal } : {}),
      ...(isUUID(playerExternal) ? { player_id: playerExternal } : {}),

      // support both naming styles to satisfy either server version
      stat_type: market,
      over_under: dir,
      market,
      direction: dir,
      ...(hasNumericLine ? { line: parsed, value: parsed } : {}),
    };

    outgoing.push(body);
  }

  if (!outgoing.length) {
    alert("Pick at least one player (choose Over or Under), then submit.");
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

      if (r.ok) saved++;
      else if (r.status === 409) console.warn("Duplicate pick:", data?.error || body);
      else console.error("Failed to save a pick:", r.status, data, body);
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
    alert("Nothing was saved. If this persists, we’ll enable external-id support on the server.");
  }
}

// ===== ROSTER HELPERS (new) =====
const INACTIVE_FLAGS = ["OUT", "DOUBTFUL"];

function isActiveFromSDIO(p) {
  // Prefer explicit booleans/strings if present
  const status = safeUpper(p.Status || p.InjuryStatus || "ACTIVE");
  const activeFlag = (p.Active === true) || status === "ACTIVE";
  const injuryStr = safeUpper(p.InjuryStatus);
  const isInactiveByInjury = INACTIVE_FLAGS.some(flag => injuryStr.includes(flag));
  return activeFlag && !isInactiveByInjury;
}

function mapPlayerBasic(p) {
  const id = p.PlayerID ?? p.StatsPlayerID ?? p.NbaDotComPlayerID ?? null;
  const name = [p.FirstName, p.LastName].filter(Boolean).join(" ") || p.Name || "Unknown Player";
  return {
    player_id: id,
    name,
    team: p.Team || "",
    position: p.Position || p.PositionCategory || "",
  };
}

async function fetchBoxscorePreferFallback(gameId) {
  // 1) Try the working endpoint first
  let res = await fetch(`${API}/boxscore-or-fallback/${gameId}`, { cache: "no-store" });
  if (res.ok) return res.json();

  // 2) Fall back to legacy /boxscore (may have PlayerGames only when live/final)
  res = await fetch(`${API}/boxscore/${gameId}`, { cache: "no-store" });
  if (res.ok) return res.json();

  // 3) Throw a detailed error
  const text = await res.text().catch(() => "");
  throw new Error(`/boxscore-or-fallback and /boxscore unavailable. Last status: ${res.status} ${text}`);
}

// ===== BOOTSTRAP =====
async function boot() {
  setupTabs();

  const gameId = Number(getQueryParam("id"));
  const qHome = getQueryParam("home"); // e.g., LAL
  const qAway = getQueryParam("away"); // e.g., BOS

  if (!gameId) {
    $("#player-lines").textContent = "No game selected.";
    return;
  }

  window.__GAME_ID__ = gameId;

  try {
    // Unified data source: prefer /boxscore-or-fallback, else /boxscore
    const boxScore = await fetchBoxscorePreferFallback(gameId);

    // Derive teams from query (preferred) or BoxScore meta
    const metaGame = boxScore?.Game || {};
    const home = qHome || metaGame.HomeTeam || "";
    const away = qAway || metaGame.AwayTeam || "";

    // Header (works even if PlayerGames are empty)
    await loadGameHeader({
      home,
      away,
      start_time: metaGame.DateTime || null,
      status: metaGame.Status || "Scheduled",
    });

    // 1) If PlayerGames are present, use them (game live or final)
    const playerGames = Array.isArray(boxScore?.PlayerGames) ? boxScore.PlayerGames : [];
    if (playerGames.length) {
      const players = playerGames.map(p => ({
        player_id: p.PlayerID,
        name: p.Name || "Unknown Player",
        team: p.Team,
        position: p.Position,
      }));
      renderPlayerLines(players);
      $("#pick-form").addEventListener("submit", submitPicks);
      return;
    }

    // 2) Pregame/finished fallback: use rosters embedded in the fallback payload
    const homeRoster = Array.isArray(boxScore?.HomeRoster) ? boxScore.HomeRoster : [];
    const awayRoster = Array.isArray(boxScore?.AwayRoster) ? boxScore.AwayRoster : [];

    if (!homeRoster.length && !awayRoster.length) {
      $("#player-lines").innerHTML = `<p class="error">No roster data available for Game ${gameId}.</p>`;
      return;
    }

    // Prefer "active" filter; if it empties out (e.g., missing InjuryStatus), fall back to full roster
    let homeActive = homeRoster.filter(isActiveFromSDIO);
    let awayActive = awayRoster.filter(isActiveFromSDIO);
    if (!homeActive.length) homeActive = homeRoster;
    if (!awayActive.length) awayActive = awayRoster;

    const players = [...homeActive, ...awayActive].map(mapPlayerBasic);

    renderPlayerLines(players);
    $("#pick-form").addEventListener("submit", submitPicks);
  } catch (err) {
    $("#player-lines").innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
    console.error("Error loading game:", err);
  }
}
document.addEventListener("DOMContentLoaded", boot);
