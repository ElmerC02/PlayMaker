// ===== CONFIG =====
const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
const API = IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net";
const APP_API = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

// Match abbreviations to full team names (for display + odds cache lookup key)
const TEAM_NAME_MAP = {
  ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets",
  CHA: "Charlotte Hornets", CHI: "Chicago Bulls", CLE: "Cleveland Cavaliers",
  DAL: "Dallas Mavericks", DEN: "Denver Nuggets", DET: "Detroit Pistons",
  GS: "Golden State Warriors", HOU: "Houston Rockets", IND: "Indiana Pacers",
  LAC: "Los Angeles Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies",
  MIA: "Miami Heat", MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves",
  NO: "New Orleans Pelicans", NY: "New York Knicks", NYK: "New York Knicks",
  OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers",
  PHO: "Phoenix Suns", PHX: "Phoenix Suns", POR: "Portland Trail Blazers",
  SAC: "Sacramento Kings", SA: "San Antonio Spurs", TOR: "Toronto Raptors",
  UTA: "Utah Jazz", WAS: "Washington Wizards",
};

// ===== USER =====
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
async function fetchJsonOk(url, opts = {}) {
  const res = await fetch(url, { cache: "no-store", ...opts });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    err.body = txt;
    throw err;
  }
  return res.json();
}
const normName = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim()
    // common suffix cleanup
    .replace(/\b(jr|sr|ii|iii|iv|v)\b$/i, "")
    .trim();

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
  subtitle.textContent = `Tipoff: ${fmtTime(game.start_time)} • Status: ${game.status || "Scheduled"}`;

  if (scoreboardTeams[0]) scoreboardTeams[0].querySelector("strong").textContent = `${game.home} (Home)`;
  if (scoreboardTeams[1]) scoreboardTeams[1].querySelector("strong").textContent = `${game.away} (Away)`;
}

// ===== NORMALIZE CACHED ODDSAPI EVENT -> [{name, line, over, under}] =====
function normalizePlayerPropsFromOddsEvent(oddsEvent) {
  if (!oddsEvent || !oddsEvent.bookmakers) return [];

  // Your backend currently returns event.odds (Odds API style) from cache
  // It may include many books; you were using bovada/draftkings
  const book = oddsEvent.bookmakers.find(b => b.key === "bovada" || b.key === "draftkings");
  if (!book) return [];

  const market = book.markets.find(m => m.key === "player_points");
  if (!market) return [];

  const tmp = [];
  for (const o of market.outcomes) {
    const playerName = o.description || o.player || o.name;
    if (!playerName) continue;
    tmp.push({
      name: playerName,
      line: Number(o.point),
      overPrice: o.name === "Over" ? o.price : null,
      underPrice: o.name === "Under" ? o.price : null,
    });
  }

  // merge over+under per player
  const map = new Map();
  for (const p of tmp) {
    const key = p.name;
    const base = map.get(key) || { name: p.name, statType: "points", line: p.line, over: null, under: null };
    if (p.overPrice != null) base.over = p.overPrice;
    if (p.underPrice != null) base.under = p.underPrice;
    // line sometimes repeats; keep first valid
    if (!Number.isFinite(base.line) && Number.isFinite(p.line)) base.line = p.line;
    map.set(key, base);
  }
  return [...map.values()].filter(x => x.name && Number.isFinite(x.line));
}

// ===== JOIN: odds props + SDIO players (by name) =====
function joinPropsToPlayers(props, players) {
  // players are SDIO objects: { PlayerID, FirstName, LastName, Team, Position, ... }
  const pMap = new Map();

  for (const pl of (players || [])) {
    const fullName =
      pl?.Name ||
      `${pl?.FirstName || ""} ${pl?.LastName || ""}`.trim();

    const k = normName(fullName);
    if (!k) continue;

    if (!pMap.has(k)) {
      pMap.set(k, {
        player_external_id: Number(pl.PlayerID) || null,
        name: fullName,
        team: pl.Team || "",
        position: pl.Position || "",
      });
    }
  }

  return (props || []).map((pr) => {
    const k = normName(pr.name);
    const hit = pMap.get(k) || null;

    return {
      ...pr,
      player_external_id: hit?.player_external_id || null,
      team: hit?.team || "",
      position: hit?.position || "",
      displayName: hit?.name || pr.name,
    };
  });
}


// ===== RENDER .field ELEMENTS (back to old working structure) =====
function renderFieldsFromJoined(joined) {
  const wrap = $("#player-lines");
  if (!joined.length) {
    wrap.innerHTML = `<p class="error">No player lines available for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  joined.forEach((p, idx) => {
    const fs = document.createElement("fieldset");
    fs.className = "field";

    // IMPORTANT: this is what your submit used to read
    if (p.player_external_id) fs.dataset.playerId = String(p.player_external_id);

    const safeId = p.player_external_id || `x${idx}`;
    const statId = `stat-${safeId}`;
    const overId = `over-${safeId}`;
    const underId = `under-${safeId}`;

    fs.innerHTML = `
      <legend>
        ${p.displayName}
        ${p.team ? `<span class="muted">(${p.team}${p.position ? " · " + p.position : ""})</span>` : ""}
        ${p.player_external_id ? "" : `<span class="muted" style="margin-left:8px">[no ID match]</span>`}
      </legend>

      <div class="field-row">
        <label for="${statId}">Stat</label>
        <select id="${statId}">
          <option value="points" data-line="${p.line}">Points</option>
        </select>
      </div>

      <div class="field-row">
        <span>Line</span>
        <strong class="locked-line">${p.line}</strong>
      </div>

      <div class="field-row">
        <span>Pick</span>
        <label><input type="radio" name="ou-${safeId}" id="${overId}" value="over" /> Over</label>
        <label><input type="radio" name="ou-${safeId}" id="${underId}" value="under" /> Under</label>
      </div>
    `;

    frag.appendChild(fs);
  });

  wrap.innerHTML = "";
  wrap.appendChild(frag);
}

// ===== SUBMIT (your old logic, unchanged) =====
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
    const playerIdAttr = fs.dataset.playerId; // SportsDataIO external player id
    const statSel = fs.querySelector("select[id^=stat-]");
    const ouRadio = [...fs.querySelectorAll('input[type="radio"]')].find(r => r.checked);
    if (!ouRadio || !statSel) continue;

    const dir = String(ouRadio.value).toLowerCase();
    const market = (statSel.value || "points").toLowerCase();
    const line = parseFloat(statSel.selectedOptions[0]?.getAttribute("data-line") || "NaN");
    if (!Number.isFinite(line)) continue;

    // If we don't have a player id, skip (otherwise DB gets 0 / null)
    const playerExternal = Number(playerIdAttr || 0);
    if (!playerExternal) continue;

    const gameExternal = window.__GAME_ID__;

    const body = {
      user_id: userId,
      game_external_id: Number(gameExternal),
      player_external_id: playerExternal,
      ...(isUUID(gameExternal) ? { game_id: gameExternal } : {}),
      stat_type: market,
      over_under: dir,
      market,
      direction: dir,
      line,
      value: line,
      line_source: "oddsapi",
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
    alert("Nothing was saved. If this persists, we’ll verify the picks endpoint in the API.");
  }
}

// ===== BOOT =====
async function boot() {
  console.log("[boot] start");
  setupTabs();

  const gameId = Number(getQueryParam("id"));
  const qHome = getQueryParam("home");
  const qAway = getQueryParam("away");

  if (!gameId) {
    $("#player-lines").textContent = "No game selected.";
    return;
  }
  window.__GAME_ID__ = gameId;

  try {
    const home = TEAM_NAME_MAP[qHome?.toUpperCase()] || qHome || "Home";
    const away = TEAM_NAME_MAP[qAway?.toUpperCase()] || qAway || "Away";

    await loadGameHeader({ home, away, start_time: null, status: "Scheduled" });

    // 1) cached odds event (Odds API event object)
    const oddsEvent = await fetchJsonOk(
      `${API}/player-props-or-fallback/${gameId}?home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`
    );
    const props = normalizePlayerPropsFromOddsEvent(oddsEvent);

    // 2) SportsDataIO players for this game (from your proxy)
    const box = await fetchJsonOk(`${API}/boxscore-or-fallback/${gameId}`);
    const players = [
      ...(box?.HomeRoster || []),
      ...(box?.AwayRoster || []),
    ];


    // 3) join by name, then render .field UI
    const joined = joinPropsToPlayers(props, players);
    renderFieldsFromJoined(joined);

    // wire submit once
    const form = $("#pick-form");
    form.removeEventListener("submit", submitPicks);
    form.addEventListener("submit", submitPicks);

    console.log("[boot] ready", {
      props: props.length,
      players: Array.isArray(players) ? players.length : 0,
      joined: joined.length,
      mapped: joined.filter(x => x.player_external_id).length,
    });
  } catch (err) {
    console.error("Error loading game:", err);
    $("#player-lines").innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
  }
}

document.addEventListener("DOMContentLoaded", boot);
