// js/game.js — players from proxy by GAME (via date+GameID), picks to DB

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
const getQP = (k) => {
  const v = new URLSearchParams(location.search).get(k);
  return v && v.trim() ? v.trim() : null;
};
const isUUID = (s) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s));
const isInt = (s) => /^\d+$/.test(String(s));

const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const today = ymd(new Date());
const plusDays = (n) => {
  const d = new Date(); d.setDate(d.getDate() + n); return ymd(d);
};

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
function loadHeader(home, away, whenText = "TBD") {
  const title = $("#game-title");
  const subtitle = $(".page-header .subtitle") || $(".subtitle");
  if (title) title.textContent = `${away || "Away"} @ ${home || "Home"}`;
  if (subtitle) subtitle.textContent = `Tipoff: ${whenText} • Status: Scheduled`;
  const teams = $$(".scoreboard .team");
  if (teams[0]) teams[0].querySelector("strong").textContent = home || "Home Team";
  if (teams[1]) teams[1].querySelector("strong").textContent = away || "Away Team";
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

    const defaultLine = 22.5; // TODO: wire to your lines endpoint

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
  try { return JSON.parse(txt); } catch { throw new Error("Invalid JSON"); }
}

// Find the game (HomeTeam/AwayTeam) by date + GameID using your working list route
async function resolveGameViaDateAndId(gameId, dateCand) {
  const url = `${DATA}/games/${encodeURIComponent(dateCand)}`;
  console.log("[game] fetching games list:", url);
  const list = await fetchJSON(url);
  if (!Array.isArray(list)) throw new Error("Unexpected games list shape");
  const match = list.find(g => String(g.GameID) === String(gameId));
  if (!match) return null;
  const home = match.HomeTeam || match.home || match.homeTeam;
  const away = match.AwayTeam || match.away || match.awayTeam;
  const when = match.DateTime ? new Date(match.DateTime).toLocaleString() : dateCand;
  if (!home || !away) return null;
  return { home, away, when };
}

// Get active players for a team abbr (tries a few common shapes)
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
    } catch {}
  }
  throw new Error(`No players endpoint found for team ${teamAbbr}.`);
}

// Try direct players-by-game first; if not, resolve teams and fetch rosters
async function fetchPlayersForGame(gameId, dateParam) {
  // 1) If proxy supports players-by-game, use it
  const byGameUrls = [
    `${DATA}/players?gameId=${encodeURIComponent(gameId)}`,
    `${DATA}/players/${encodeURIComponent(gameId)}`
  ];
  for (const url of byGameUrls) {
    try {
      console.log("[game] fetching players by game:", url);
      const arr = await fetchJSON(url);
      if (Array.isArray(arr) && arr.length) return { players: arr, meta: null };
    } catch {}
  }

  // 2) Fallback: resolve Home/Away via list by date, then fetch rosters
  const dateCandidates = Array.from(
    new Set([dateParam, today, plusDays(1), plusDays(-1)].filter(Boolean))
  );

  let meta = null;
  for (const d of dateCandidates) {
    try {
      const m = await resolveGameViaDateAndId(gameId, d);
      if (m) { meta = m; break; }
    } catch {}
  }
  if (!meta) throw new Error("Could not resolve game (need HomeTeam/AwayTeam).");

  loadHeader(meta.home, meta.away, meta.when);

  const [homePlayers, awayPlayers] = await Promise.all([
    fetchPlayersByTeam(meta.home),
    fetchPlayersByTeam(meta.away),
  ]);

  // Merge & de-dupe by PlayerID
  const map = new Map();
  [...homePlayers, ...awayPlayers].forEach(p => {
    const key = p.PlayerID ?? p.playerId ?? p.id;
    if (!map.has(key)) map.set(key, p);
  });
  return { players: [...map.values()], meta };
}

// ===== BOOT =====
async function boot() {
  setupTabs();

  // Expect numeric external game id in ?id= (fallback to ?gameId=); optional ?date=YYYY-MM-DD
  const gid = getQP("id") || getQP("gameId");
  const dateParam = getQP("date"); // recommended to pass from index links
  if (!gid) {
    $("#player-lines").textContent = "No game selected. Open via games list.";
    return;
  }
  window.__GAME_ID__ = gid;

  const statusEl = $("#page-status");
  const container = $("#player-lines");
  container?.setAttribute("aria-busy", "true");
  if (statusEl) statusEl.textContent = "Loading players…";

  try {
    const { players, meta } = await fetchPlayersForGame(gid, dateParam);
    if (meta) loadHeader(meta.home, meta.away, meta.when);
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