// ===== CONFIG =====
const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
const API = IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net";
const APP_API = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

// Match abbreviations to full team names (display + odds cache lookup key)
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
    .replace(/\b(jr|sr|ii|iii|iv|v)\b$/i, "")
    .trim();

function isUUID(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(s || "")
  );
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

  if (title) title.textContent = `${game.away} @ ${game.home}`;
  if (subtitle)
    subtitle.textContent = `Tipoff: ${fmtTime(game.start_time)} • Status: ${
      game.status || "Scheduled"
    }`;

  if (scoreboardTeams[0])
    scoreboardTeams[0].querySelector("strong").textContent = `${game.home} (Home)`;
  if (scoreboardTeams[1])
    scoreboardTeams[1].querySelector("strong").textContent = `${game.away} (Away)`;
}

// ===== ODDS NORMALIZE (cached OddsAPI event object -> merged player props) =====
function normalizePlayerPropsFromOddsEvent(oddsEvent) {
  if (!oddsEvent) return [];

  // Some responses might already be odds-style {bookmakers:[]}
  const ev = oddsEvent?.bookmakers
    ? oddsEvent
    : oddsEvent?.odds?.bookmakers
    ? oddsEvent.odds
    : null;
  if (!ev || !ev.bookmakers) return [];

  const book = ev.bookmakers.find((b) => b.key === "bovada" || b.key === "draftkings");
  if (!book) return [];

  const market = book.markets?.find((m) => m.key === "player_points");
  if (!market || !Array.isArray(market.outcomes)) return [];

  const tmp = [];
  for (const o of market.outcomes) {
    const playerName = o.description || o.player || o.name;
    if (!playerName) continue;

    tmp.push({
      name: playerName,
      statType: "points",
      line: Number(o.point),
      overPrice: o.name === "Over" ? o.price : null,
      underPrice: o.name === "Under" ? o.price : null,
    });
  }

  const map = new Map();
  for (const p of tmp) {
    const key = p.name;
    const base = map.get(key) || {
      name: p.name,
      statType: "points",
      line: p.line,
      over: null,
      under: null,
    };
    if (p.overPrice != null) base.over = p.overPrice;
    if (p.underPrice != null) base.under = p.underPrice;
    if (!Number.isFinite(base.line) && Number.isFinite(p.line)) base.line = p.line;
    map.set(key, base);
  }

  return [...map.values()].filter((x) => x.name && Number.isFinite(x.line));
}

// ===== JOIN props -> /players?gameId= (gives external player id) =====
function joinPropsToPlayers(props, players) {
  const pMap = new Map();

  for (const pl of players || []) {
    const fullName =
      pl?.name || pl?.Name || `${pl?.FirstName || ""} ${pl?.LastName || ""}`.trim();
    const k = normName(fullName);
    if (!k) continue;

    if (!pMap.has(k)) {
      pMap.set(k, {
        player_external_id:
          Number(pl.player_external_id ?? pl.PlayerID ?? pl.PlayerId ?? pl.playerId) || null,
        name: fullName,
        team: pl.team || pl.Team || "",
        position: pl.position || pl.Position || "",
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

// ===== RENDER (.field but styled as slate + toggle buttons) =====
function renderSlateFields(joined) {
  const wrap = $("#player-lines");
  if (!wrap) return;

  if (!joined.length) {
    wrap.innerHTML = `<p class="error">No player lines available for this game.</p>`;
    return;
  }

  const frag = document.createDocumentFragment();

  joined.forEach((p, idx) => {
    const fs = document.createElement("fieldset");
    fs.className = "field slate-card";

    // IMPORTANT for submit
    if (p.player_external_id) fs.dataset.playerId = String(p.player_external_id);

    const safeId = p.player_external_id || `x${idx}`;
    const statId = `stat-${safeId}`;

    // store these for submit without relying on radio UI
    fs.dataset.statType = "points";
    fs.dataset.line = String(p.line || "");
    fs.dataset.selected = ""; // "over" | "under" | ""

    fs.innerHTML = `
      <div class="slate-head">
        <legend class="slate-title">
          <span class="player-name">${p.displayName}</span>
          ${
            p.team
              ? `<span class="muted player-meta">${p.team}${
                  p.position ? " · " + p.position : ""
                }</span>`
              : ""
          }
          ${p.player_external_id ? "" : `<span class="muted slate-warn">[no ID match]</span>`}
        </legend>

        <div class="slate-sub">Points: <strong class="locked-line">${p.line}</strong></div>
      </div>

      <div class="field-row" style="display:none">
        <label for="${statId}">Stat</label>
        <select id="${statId}">
          <option value="points" data-line="${p.line}">Points</option>
        </select>
      </div>

      <div class="slate-actions" role="group" aria-label="Pick over or under">
        <button type="button" class="slate-btn pick-btn" data-choice="over">
          <span class="btn-top">Over</span>
          <span class="btn-bottom price">${p.over ?? "—"}</span>
        </button>

        <button type="button" class="slate-btn pick-btn" data-choice="under">
          <span class="btn-top">Under</span>
          <span class="btn-bottom price">${p.under ?? "—"}</span>
        </button>
      </div>
    `;

    frag.appendChild(fs);
  });

  wrap.innerHTML = "";
  wrap.appendChild(frag);

  // Toggle behavior: click once selects, click same again unselects
  $$("#player-lines .field.slate-card").forEach((fs) => {
    const btns = $$(".pick-btn", fs);
    btns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const choice = btn.dataset.choice; // over/under
        const already = btn.classList.contains("is-selected");

        // unselect if clicking same again
        if (already) {
          btn.classList.remove("is-selected");
          fs.dataset.selected = "";
          return;
        }

        // select this, unselect other
        btns.forEach((b) => b.classList.toggle("is-selected", b === btn));
        fs.dataset.selected = choice;
      });
    });
  });
}

// ===== SUBMIT =====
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
    const selected = (fs.dataset.selected || "").toLowerCase(); // over/under
    if (!selected) continue;

    const statSel = fs.querySelector("select[id^=stat-]");
    const market = (statSel?.value || fs.dataset.statType || "points").toLowerCase();

    // pull line from the hidden select option (same as before)
    const line = parseFloat(
      statSel?.selectedOptions?.[0]?.getAttribute("data-line") || fs.dataset.line || "NaN"
    );
    if (!Number.isFinite(line)) continue;

    const playerExternal = Number(playerIdAttr || 0);
    if (!playerExternal) continue;

    const gameExternal = window.__GAME_ID__;

    outgoing.push({
      user_id: userId,
      game_external_id: Number(gameExternal),
      player_external_id: playerExternal,
      ...(isUUID(gameExternal) ? { game_id: gameExternal } : {}),
      stat_type: market,
      over_under: selected,
      market,
      direction: selected,
      line,
      value: line,
      line_source: "oddsapi",
    });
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
  setupTabs();

  const gameId = Number(getQueryParam("id"));
  const qHome = getQueryParam("home");
  const qAway = getQueryParam("away");

  if (!gameId) {
    const el = $("#player-lines");
    if (el) el.textContent = "No game selected.";
    return;
  }
  window.__GAME_ID__ = gameId;

  try {
    const home = TEAM_NAME_MAP[qHome?.toUpperCase()] || qHome || "Home";
    const away = TEAM_NAME_MAP[qAway?.toUpperCase()] || qAway || "Away";

    await loadGameHeader({ home, away, start_time: null, status: "Scheduled" });

    // 1) cached odds event
    const oddsEvent = await fetchJsonOk(
      `${API}/player-props-or-fallback/${gameId}?home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`
    );
    const props = normalizePlayerPropsFromOddsEvent(oddsEvent);

    // 2) players (external IDs) from proxy
    const players = await fetchJsonOk(`${API}/players?gameId=${encodeURIComponent(gameId)}`);

    // 3) join -> render slate
    const joined = joinPropsToPlayers(props, players);
    renderSlateFields(joined);

    const form = $("#pick-form");
    if (form) {
      form.removeEventListener("submit", submitPicks);
      form.addEventListener("submit", submitPicks);
    }
  } catch (err) {
    console.error("Error loading game:", err);
    const el = $("#player-lines");
    if (el) el.innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
  }
}

document.addEventListener("DOMContentLoaded", boot);
