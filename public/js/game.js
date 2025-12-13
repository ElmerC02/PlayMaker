// ===== CONFIG =====
const cfg = window.PlayMakerConfig || {};
const IS_LOCAL = cfg.IS_LOCAL ?? (location.hostname === "localhost" || location.hostname === "127.0.0.1");
const API = cfg.API_BASE_DATA ?? (IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net");
const APP_API = cfg.APP_API ?? (IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api");

// Match abbreviations to full team names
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

async function fetchRoster(gameId) {
  try {
    const endpoints = [
      `${API}/players?gameId=${encodeURIComponent(gameId)}`,
      `${APP_API}/players?gameId=${encodeURIComponent(gameId)}`,
    ];

    for (const url of endpoints) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arr = await res.json();
        if (Array.isArray(arr)) return arr;
      } catch (err) {
        console.warn(`[game] roster fetch failed for ${url}`, err.message);
      }
    }
    return [];
    const res = await fetch(`${APP_API}/players?gameId=${encodeURIComponent(gameId)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.json();
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    console.warn("[game] roster fetch failed", e.message);
    return [];
  }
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
  subtitle.textContent = `Tipoff: ${fmtTime(game.start_time)} • Status: ${game.status || "Scheduled"}`;

  if (scoreboardTeams[0]) {
    scoreboardTeams[0].querySelector("strong").textContent = `${game.home} (Home)`;
  }
  if (scoreboardTeams[1]) {
    scoreboardTeams[1].querySelector("strong").textContent = `${game.away} (Away)`;
  }
}

// ===== NORMALIZE ODDSAPI PLAYER PROPS =====
const normName = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

function normalizePlayerProps(raw, roster = []) {
  // 1) Build a lookup from the roster so we can attach player IDs for picks
  const rosterIndex = new Map();
  roster.forEach((p) => {
    const name = normName(p.name || `${p.first_name || ""} ${p.last_name || ""}`);
    if (name) rosterIndex.set(name, { id: p.player_id || p.id, team: p.team });
  });

  // 2) Normalize OddsAPI event payloads (bookmakers/markets/outcomes)
  if (raw && raw.bookmakers) {
    const book = raw.bookmakers.find((b) => b.key === "draftkings" || b.key === "bovada");
    const market = book?.markets?.find((m) => m.key === "player_points");
    if (!market) return [];

    const merged = new Map();
    for (const o of market.outcomes || []) {
      const name = o.description || o.player || o.name;
      if (!name) continue;
      const key = normName(name);
      const base = merged.get(key) || {
        name,
        statType: "points",
        line: o.point,
        over: null,
        under: null,
        playerId: rosterIndex.get(key)?.id || null,
        team: rosterIndex.get(key)?.team || "",
      };
      if (o.name === "Over") base.over = o.price;
      if (o.name === "Under") base.under = o.price;
      merged.set(key, base);
    }
    return [...merged.values()];
  }

  // 3) Normalize already-flattened arrays from the backend
  if (Array.isArray(raw)) {
    const merged = new Map();
    for (const p of raw) {
      const name = p.Name || p.name;
      if (!name) continue;
      const key = normName(name);
      const stat = (p.StatType || p.statType || "points").toString().toLowerCase();
      const dir = (p.OverUnder || p.direction || p.Dir || p.name)?.toString().toLowerCase();
      const base = merged.get(key) || {
        name,
        statType: stat,
        line: Number(p.Line ?? p.line),
        over: null,
        under: null,
        playerId: p.PlayerID ?? p.player_id ?? p.playerId ?? rosterIndex.get(key)?.id ?? null,
        team: rosterIndex.get(key)?.team || "",
      };
      if (dir === "over") base.over = p.Price ?? p.price ?? p.Odds ?? p.odds ?? null;
      if (dir === "under") base.under = p.Price ?? p.price ?? p.Odds ?? p.odds ?? null;
      merged.set(key, base);
    }
    return [...merged.values()];
  }

  return [];
}

// ===== RENDER PLAYER CARDS =====
function renderPlayerLinesFromProps(players) {
  const wrap = document.getElementById("player-lines");
  if (!players.length) {
    wrap.innerHTML = `<p class="error">No player props available for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  players.forEach((p) => {
    const card = document.createElement("div");
    card.className = "player-card";
    card.dataset.player = p.name;
    card.dataset.playerId = p.playerId || "";
    card.dataset.line = p.line;
    card.dataset.statType = p.statType || "points";

    card.innerHTML = `
      <h4 class="player-name">${p.name}</h4>
      <p class="player-line">${p.statType}: <strong>${p.line}</strong></p>

      <div class="btn-group">
        <button class="btn-prop over-btn" data-choice="over">Over <span class="price">${p.over ?? "—"}</span></button>
        <button class="btn-prop under-btn" data-choice="under">Under <span class="price">${p.under ?? "—"}</span></button>
      </div>
    `;

    // Add toggle logic: only one button active per player
    const overBtn = card.querySelector(".over-btn");
    const underBtn = card.querySelector(".under-btn");

    [overBtn, underBtn].forEach((btn) => {
      btn.addEventListener("click", () => {
        overBtn.classList.toggle("selected", btn === overBtn);
        underBtn.classList.toggle("selected", btn === underBtn);
        card.dataset.selected = btn.dataset.choice;
      });
    });

    frag.appendChild(card);
  });

  wrap.innerHTML = "";
  wrap.appendChild(frag);
}


// ===== SUBMIT =====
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

  const cards = [...document.querySelectorAll("#player-lines .player-card")];
  if (!cards.length) return;

  const outgoing = [];

  for (const card of cards) {
    const selection = card.dataset.selected;
    if (!selection) continue;

    const dir = String(selection).toLowerCase();
    const market = (card.dataset.statType || "points").toLowerCase();
    const line = parseFloat(card.dataset.line || "NaN");
    const playerIdAttr = card.dataset.playerId;
    if (!Number.isFinite(line) || !playerIdAttr) continue;

    const gameExternal = window.__GAME_ID__;
    const playerExternal = Number(playerIdAttr || 0);

    const body = {
      user_id: userId,
      game_external_id: Number(gameExternal),
      player_external_id: Number(playerExternal),
      ...(isUUID(gameExternal) ? { game_id: gameExternal } : {}),
      ...(isUUID(playerExternal) ? { player_id: playerExternal } : {}),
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
    alert("Nothing was saved. If this persists, we’ll verify the props endpoint in the proxy.");
  }
}

// ===== BOOT =====
async function boot() {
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
    // convert abbreviations to full team names
    const home = TEAM_NAME_MAP[qHome?.toUpperCase()] || qHome || "Home";
    const away = TEAM_NAME_MAP[qAway?.toUpperCase()] || qAway || "Away";

    await loadGameHeader({
      home,
      away,
      start_time: null,
      status: "Scheduled",
    });

    const [propsRaw, roster] = await Promise.all([
      fetch(
        `${API}/player-props-or-fallback/${gameId}?home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`,
        { cache: "no-store" }
      )
        .then(r => r.json())
        .catch(() => []),
      fetchRoster(gameId),
    ]);

    const playersWithProps = normalizePlayerProps(propsRaw, roster);

    playersWithProps.sort((a, b) =>
      (a.team || "").localeCompare(b.team || "") ||
      (a.name || "").localeCompare(b.name || "")
    );

    renderPlayerLinesFromProps(playersWithProps);
    $("#pick-form").addEventListener("submit", submitPicks);
  } catch (err) {
    $("#player-lines").innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
    console.error("Error loading game:", err);
  }
}

document.addEventListener("DOMContentLoaded", boot);
