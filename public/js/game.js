// ===== CONFIG =====
const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
const API = IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net";
const APP_API = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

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

// ===== PROPS NORMALIZATION =====
function normalizePlayerProps(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.Props) ? raw.Props
    : Array.isArray(raw?.PlayerProps) ? raw.PlayerProps
    : [];

  const outMap = new Map();

  const read = (o, keys) => {
    for (const k of keys) {
      const v = o?.[k];
      if (v !== undefined && v !== null && String(v).trim() !== "") return v;
    }
    return null;
  };

  for (const p of arr) {
    const pid = Number(read(p, ["PlayerID", "StatsPlayerID", "PlayerId", "Id"])) || 0;
    if (!pid) continue;

    const first = read(p, ["FirstName"]) || "";
    const last = read(p, ["LastName"]) || "";
    const name = read(p, ["Name"]) || `${first} ${last}`.trim() || "Unknown Player";
    const team = read(p, ["Team", "TeamAbbr"]) || "";
    const position = read(p, ["Position"]) || "";

    let t = String(read(p, ["StatType", "PropType", "Market"]) || "").toLowerCase();
    if (!/points|rebounds|assists|pra|three|block|steal|stocks|pts|rebs|asts/.test(t)) {
      if (/point/i.test(t)) t = "points";
      else if (/assist/i.test(t)) t = "assists";
      else if (/rebound/i.test(t)) t = "rebounds";
    }

    const mktMap = new Map([
      ["points","points"],["pts","points"],
      ["rebounds","rebounds"],["rebs","rebounds"],
      ["assists","assists"],["asts","assists"],
      ["pra","pra"],["pts+reb+ast","pra"],["pts+reb+asts","pra"],
      ["threes","threes"],["3pm","threes"],["threepointersmade","threes"],
      ["blocks","blocks"],["steals","steals"],
      ["stocks","stocks"],["blk+stl","stocks"],
    ]);
    const market = mktMap.get(t) || t || "points";

    const line = Number(read(p, ["Line", "Value", "OverUnder", "OverUnderPoints"]));
    if (!Number.isFinite(line)) continue;

    if (!outMap.has(pid)) outMap.set(pid, { player_id: pid, name, team, position, markets: [] });
    const rec = outMap.get(pid);
    if (!rec.markets.some((x) => x.market === market)) rec.markets.push({ market, line });
  }

  const out = [];
  for (const rec of outMap.values()) {
    rec.markets = rec.markets.filter((m) => ["points","rebounds","assists"].includes(m.market));
    if (rec.markets.length) out.push(rec);
  }
  return out;
}

function labelForMarket(market) {
  switch (market) {
    case "points": return "Points";
    case "rebounds": return "Rebounds";
    case "assists": return "Assists";
    default: return market;
  }
}

// ===== RENDER (LOCKED LINES) =====
function renderPlayerLinesFromProps(playersWithProps) {
  const wrap = $("#player-lines");
  if (!playersWithProps.length) {
    wrap.innerHTML = `<p class="error">No player lines available for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  playersWithProps.forEach((p) => {
    const fs = document.createElement("fieldset");
    fs.className = "field";
    fs.dataset.playerId = String(p.player_id);

    const statId = `stat-${p.player_id}`;
    const lineViewId = `line-${p.player_id}`;
    const overId = `over-${p.player_id}`;
    const underId = `under-${p.player_id}`;

    const marketOptions = p.markets
      .map(m => `<option value="${m.market}" data-line="${m.line}">${labelForMarket(m.market)}</option>`)
      .join("");

    const defaultLine = p.markets[0]?.line ?? "—";

    fs.innerHTML = `
      <legend>${p.name} <span class="muted">(${p.team}${p.position ? " · " + p.position : ""})</span></legend>

      <div class="field-row">
        <label for="${statId}">Stat</label>
        <select id="${statId}" data-player-id="${p.player_id}">
          ${marketOptions}
        </select>
      </div>

      <div class="field-row">
        <span>Line</span>
        <strong id="${lineViewId}" class="locked-line">${defaultLine}</strong>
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

  $("#player-lines").innerHTML = "";
  $("#player-lines").appendChild(frag);

  playersWithProps.forEach((p) => {
    const sel = document.getElementById(`stat-${p.player_id}`);
    const lineEl = document.getElementById(`line-${p.player_id}`);
    if (!sel || !lineEl) return;
    sel.addEventListener("change", () => {
      const opt = sel.selectedOptions[0];
      lineEl.textContent = opt?.getAttribute("data-line") ?? "—";
    });
  });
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

  const fieldsets = [...document.querySelectorAll("#player-lines .field")];
  if (!fieldsets.length) return;

  const outgoing = [];

  for (const fs of fieldsets) {
    const playerIdAttr = fs.dataset.playerId;
    const statSel = fs.querySelector("select[id^=stat-]");
    const ouRadio = [...fs.querySelectorAll('input[type="radio"]')].find(r => r.checked);
    if (!ouRadio || !statSel) continue;

    const dir = String(ouRadio.value).toLowerCase();
    const market = (statSel.value || "points").toLowerCase();
    const line = parseFloat(statSel.selectedOptions[0]?.getAttribute("data-line") || "NaN");
    if (!Number.isFinite(line)) continue;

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

    const propsRaw = await fetch(
      `${API}/player-props-or-fallback/${gameId}?home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`,
      { cache: "no-store" }
    )
      .then(r => r.json())
      .catch(() => []);

    const playersWithProps = normalizePlayerProps(propsRaw);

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
