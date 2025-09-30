// js/game.js — players from proxy by GAME, picks to DB

// ===== BASES =====
const DATA = (typeof window !== "undefined" && window.API_BASE_DATA)
  ? window.API_BASE_DATA
  : "https://proxy.eocyber.net";         // SportsDataIO proxy (games/players)

const DB = (typeof window !== "undefined" && window.API_BASE_DB)
  ? window.API_BASE_DB
  : "https://api.eocyber.net";           // Your Postgres API (users/picks)

// ===== UTIL =====
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const getQueryParam = (name) => {
  const v = new URLSearchParams(location.search).get(name);
  return v && v.trim() ? v.trim() : null;
};
const isUUID = (s) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s));
const isInt = (s) => /^\d+$/.test(String(s));

// ===== TABS (if present) =====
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

// ===== HEADER (optional pretties) =====
function loadGameHeaderFromTeams(homeAbbr, awayAbbr, whenText = "TBD") {
  const title = $("#game-title");
  const subtitle = $(".page-header .subtitle") || $(".subtitle");
  if (title) title.textContent = `${awayAbbr || "Away"} @ ${homeAbbr || "Home"}`;
  if (subtitle) subtitle.textContent = `Tipoff: ${whenText} • Status: Scheduled`;
  const teams = $$(".scoreboard .team");
  if (teams[0]) teams[0].querySelector("strong").textContent = homeAbbr || "Home Team";
  if (teams[1]) teams[1].querySelector("strong").textContent = awayAbbr || "Away Team";
}

// ===== RENDER =====
function renderPlayerLines(players) {
  const wrap = $("#player-lines");
  if (!players?.length) {
    wrap.innerHTML = `<p class="error">No players found for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  players.forEach((p) => {
    // Prefer external numeric id from SportsDataIO
    const extId = p.PlayerID ?? p.playerId ?? p.id ?? p.player_id;
    const playerExt = Number(extId);
    const playerUUID = isUUID(extId) ? String(extId)
      : (isUUID(p.id) ? String(p.id)
      : (isUUID(p.player_id) ? String(p.player_id) : null));

    const first = p.FirstName ?? p.firstName ?? "";
    const last  = p.LastName  ?? p.lastName  ?? "";
    const name  = p.Name || [first, last].filter(Boolean).join(" ") || "Player";
    const team  = p.Team ?? p.team ?? p.TeamAbbr ?? p.team_abbrev ?? "";
    const pos   = p.Position ?? p.position ?? "";

    // TODO: replace with real market line from your lines endpoint
    const defaultLine = 22.5;

    const key = playerUUID || playerExt; // stable key for inputs
    const fs = document.createElement("fieldset");
    fs.className = "field";
    fs.innerHTML = `
      <legend>${name} <span class="muted">(${team}${pos ? " · " + pos : ""})</span></legend>

      <div class="field-row">
        <label for="stat-${key}">Stat</label>
        <select id="stat-${key}" data-player-uuid="${playerUUID || ""}" data-player-ext="${playerExt || ""}" data-player-name="${name}" data-team="${team}">
          <option value="points">Points</option>
          <option value="rebounds">Rebounds</option>
          <option value="assists">Assists</option>
        </select>
      </div>

      <div class="field-row">
        <label for="line-${key}">Line</label>
        <input type="number" id="line-${key}" min="0" max="200" step="0.5" value="${defaultLine}" />
      </div>

      <div class="field-row">
        <span>Pick</span>
        <label><input type="radio" name="ou-${key}" value="over" /> Over</label>
        <label><input type="radio" name="ou-${key}" value="under" /> Under</label>
      </div>

      <p class="error" id="err-${key}" hidden></p>
    `;
    frag.appendChild(fs);
  });

  const root = $("#player-lines");
  root.innerHTML = "";
  root.appendChild(frag);
}

// ===== SAVE PICKS =====
async function saveOnePick(body) {
  try {
    const r = await fetch(`${DB}/api/picks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, data };
  } catch (e) {
    return { status: 0, data: { error: e.message } };
  }
}

async function submitPicks(e) {
  e.preventDefault();

  const user = JSON.parse(localStorage.getItem("pm_user") || "null");
  if (!user?.id) {
    alert("Please log in first.");
    location.href = "login.html";
    return;
  }

  const root = $("#player-lines");
  const fieldsets = $$(".field", root);
  if (!fieldsets.length) return;

  const gidParam = window.__GAME_ID__;
  const gameUUID = isUUID(gidParam) ? gidParam : null;
  const gameExt  = isInt(gidParam) ? Number(gidParam) : null;

  const outgoing = [];

  fieldsets.forEach((fs) => {
    const statSel = $("select[id^=stat-]", fs);
    const lineInp = $("input[id^=line-]", fs);
    const ou = $$("input[type=radio]", fs).find((r) => r.checked)?.value;

    const playerUUID = statSel?.dataset.playerUuid || null;
    const playerExt  = statSel?.dataset.playerExt ? Number(statSel.dataset.playerExt) : null;
    const playerName = statSel?.dataset.playerName || null;
    const teamAbbrev = statSel?.dataset.team || null;

    const line = Number(lineInp?.value);
    const market = statSel?.value || "points";

    const key = (playerUUID || playerExt || "unknown");
    const err = $(`#err-${key}`);

    // validate
    if (!market || !Number.isFinite(line) || !ou || (!playerUUID && !Number.isFinite(playerExt))) {
      if (err) {
        err.textContent = !ou
          ? "Please choose Over or Under."
          : "Please enter a numeric line (and ensure player id exists).";
        err.hidden = false;
      }
      return;
    }
    if (err) err.hidden = true;

    // Include both internal (uuid) and external (numeric) ids when available
    outgoing.push({
      user_id: user.id,
      game_id: gameUUID || null,
      player_id: playerUUID || null,
      game_external_id: gameExt,
      player_external_id: playerExt,
      market,
      value: line,
      direction: String(ou).toLowerCase(),
      player_name: playerName,
      team_abbrev: teamAbbrev
    });
  });

  if (!outgoing.length) {
    alert("Select at least one player, choose Over/Under, and enter a line.");
    return;
  }

  for (const body of outgoing) {
    const { status, data } = await saveOnePick(body);
    if (!(status === 201 && data?.ok)) {
      console.error("Failed to save pick:", status, data);
      if (status === 400 && data?.error?.toLowerCase().includes("missing required fields")) {
        alert("Your DB API likely still requires internal UUIDs. We sent external ids too. Enable external-id support on the server or open this game via a UUID link.");
      } else {
        alert(data?.error || `Failed to save pick (HTTP ${status}).`);
      }
      return;
    }
  }

  alert("✅ Your picks were saved!");
  if (confirm("View your picks now?")) location.href = "picks.html";
}

// ===== PROXY HELPERS =====
async function fetchJSON(url) {
  const rsp = await fetch(url, { cache: "no-store" });
  const txt = await rsp.text();
  if (!rsp.ok) throw new Error(`${rsp.status}: ${txt.slice(0, 240)}`);
  try { return JSON.parse(txt); } catch { throw new Error("Invalid JSON from proxy"); }
}

// Get game meta → { HomeTeam, AwayTeam, DateTime } (tries common shapes)
async function fetchGameMetaById(gameId) {
  const urls = [
    `${DATA}/game/${encodeURIComponent(gameId)}`,         // e.g. /game/21367
    `${DATA}/games/${encodeURIComponent(gameId)}`,        // e.g. /games/21367
    `${DATA}/games/by-id/${encodeURIComponent(gameId)}`,  // e.g. /games/by-id/21367
  ];
  for (const url of urls) {
    try {
      console.log("[game] fetching game meta:", url);
      const obj = await fetchJSON(url);
      // Accept either a single object or an array with one element
      const g = Array.isArray(obj) ? obj[0] : obj;
      if (!g) continue;
      const home = g.HomeTeam || g.home || g.homeTeam;
      const away = g.AwayTeam || g.away || g.awayTeam;
      const dt   = g.DateTime || g.game_time || g.start_time || null;
      if (home && away) return { home, away, when: dt ? new Date(dt).toLocaleString() : "TBD" };
    } catch (e) {
      // try next shape
    }
  }
  throw new Error("Could not resolve game meta on proxy (need HomeTeam/AwayTeam).");
}

// Get active players for a team abbr (tries common shapes)
async function fetchPlayersByTeam(teamAbbr) {
  const urls = [
    `${DATA}/players?team=${encodeURIComponent(teamAbbr)}`,   // /players?team=LAL
    `${DATA}/players/team/${encodeURIComponent(teamAbbr)}`,   // /players/team/LAL
    `${DATA}/players/${encodeURIComponent(teamAbbr)}`,        // /players/LAL
  ];
  for (const url of urls) {
    try {
      console.log("[game] fetching players by team:", url);
      const arr = await fetchJSON(url);
      if (Array.isArray(arr)) return arr;
    } catch (e) {
      // try next
    }
  }
  throw new Error(`No players endpoint found for team ${teamAbbr}.`);
}

// Main: given external numeric game id, return combined home+away active players
async function fetchPlayersForGame(gameId) {
  // First, resolve which teams are playing
  const meta = await fetchGameMetaById(gameId);
  loadGameHeaderFromTeams(meta.home, meta.away, meta.when);

  // Fetch rosters for both teams
  const [homePlayers, awayPlayers] = await Promise.all([
    fetchPlayersByTeam(meta.home),
    fetchPlayersByTeam(meta.away),
  ]);

  // Merge and de-duplicate by PlayerID
  const map = new Map();
  [...homePlayers, ...awayPlayers].forEach(p => {
    const key = p.PlayerID ?? p.playerId ?? p.id;
    if (!map.has(key)) map.set(key, p);
  });
  return [...map.values()];
}

// ===== BOOT =====
async function boot() {
  setupTabs();

  // Expect numeric external game id in ?id= (fallback to ?gameId=)
  const gid = getQueryParam("id") || getQueryParam("gameId");
  if (!gid) {
    $("#player-lines").textContent = "No game selected. Open via games list.";
    return;
  }
  window.__GAME_ID__ = gid; // numeric external id (or uuid if you ever pass one)

  const statusEl = $("#page-status");
  const container = $("#player-lines");
  container?.setAttribute("aria-busy", "true");
  if (statusEl) statusEl.textContent = "Loading players…";

  try {
    const players = await fetchPlayersForGame(gid);
    renderPlayerLines(players);

    const form = $("#pick-form");
    if (form) form.addEventListener("submit", submitPicks);

    if (statusEl) statusEl.textContent = "Players loaded.";
  } catch (err) {
    console.error(err);
    $("#player-lines").innerHTML = `<p class="error">Error loading players: ${err.message}</p>`;
    if (statusEl) statusEl.textContent = "Error loading players.";
  } finally {
    container?.removeAttribute("aria-busy");
  }
}

document.addEventListener("DOMContentLoaded", boot);