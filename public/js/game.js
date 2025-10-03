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

async function fetchJsonOk(url, opts = {}) {
  const res = await fetch(url, { cache: "no-store", ...opts });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    err.payload = text;
    throw err;
  }
  return res.json();
}

async function firstOk(urls) {
  let lastErr = null;
  for (const u of urls) {
    try {
      const j = await fetchJsonOk(u);
      return { url: u, json: j };
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  throw new Error("No URLs provided");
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
/**
 * Accepts various SDIO payloads and returns:
 * Map<player_id, { player_id, name, team, position, markets: [{market, line}] }>
 *
 * Recognized stat labels (case-insensitive):
 *   points, rebounds, assists, pra, pts+reb, pts+ast, reb+ast, threes, blocks, steals, stocks
 * We’ll display only points/rebounds/assists in the current UI.
 */
function normalizePlayerProps(raw) {
  const byPlayer = new Map();

  // Common SDIO shapes:
  // - Array of { PlayerID, Name, Team, Position, StatType, Line }
  // - Array of { PlayerID, FirstName, LastName, Team, Position, PropType, Value }
  // - Array of { PlayerID, ... , Market, Line }
  const arr = Array.isArray(raw) ? raw : (
    Array.isArray(raw?.PlayerProps) ? raw.PlayerProps :
    Array.isArray(raw?.Props) ? raw.Props :
    []
  );

  const readStr = (x, ...keys) => {
    for (const k of keys) {
      const v = x?.[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };
  const readNum = (x, ...keys) => {
    for (const k of keys) {
      const v = x?.[k];
      const n = typeof v === "number" ? v : (typeof v === "string" ? parseFloat(v) : NaN);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };

  for (const p of arr) {
    const player_id = Number(p.PlayerID ?? p.StatsPlayerID ?? p.Id ?? p.PlayerId ?? 0) || 0;
    if (!player_id) continue;

    const first = readStr(p, "FirstName") || "";
    const last = readStr(p, "LastName") || "";
    const name = readStr(p, "Name") || `${first} ${last}`.trim() || "Unknown Player";
    const team = readStr(p, "Team") || readStr(p, "TeamAbbr") || "";
    const position = readStr(p, "Position") || "";

    let rawType = readStr(p, "StatType") || readStr(p, "PropType") || readStr(p, "Market") || "";
    rawType = (rawType || "").toLowerCase();

    // map vendor variants to our canonical market keys
    const marketMap = new Map([
      ["points", "points"], ["pts", "points"],
      ["rebounds", "rebounds"], ["rebs", "rebounds"],
      ["assists", "assists"], ["asts", "assists"],
      ["pra", "pra"], ["pts+reb+ast", "pra"], ["pts+reb+asts", "pra"],
      ["pts+reb", "pts+reb"], ["pointsrebounds", "pts+reb"],
      ["pts+ast", "pts+ast"],
      ["reb+ast", "reb+ast"],
      ["threes", "threes"], ["3pm", "threes"], ["threepointersmade", "threes"],
      ["blocks", "blocks"], ["steals", "steals"],
      ["stocks", "stocks"], ["blk+stl", "stocks"],
    ]);

    // try to smart-detect when rawType includes words like "player points"
    if (!marketMap.has(rawType)) {
      if (/point/i.test(rawType)) rawType = "points";
      else if (/assist/i.test(rawType)) rawType = "assists";
      else if (/rebound/i.test(rawType)) rawType = "rebounds";
    }

    const market = marketMap.get(rawType) || rawType || "points";
    const line = readNum(p, "Line", "Value", "OverUnder", "OverUnderPoints");

    if (!Number.isFinite(line)) continue; // skip malformed

    if (!byPlayer.has(player_id)) {
      byPlayer.set(player_id, { player_id, name, team, position, markets: [] });
    }
    const rec = byPlayer.get(player_id);

    // dedupe same market if duplicates
    if (!rec.markets.some((m) => m.market === market)) {
      rec.markets.push({ market, line });
    }
  }

  // Only expose PTS/REB/AST for now (simple UI). Keep others if you want later.
  for (const rec of byPlayer.values()) {
    rec.markets = rec.markets.filter(m => ["points", "rebounds", "assists"].includes(m.market));
  }

  // Drop players with no supported markets
  return [...byPlayer.values()].filter(p => p.markets.length);
}

// ===== PLAYER RENDERING (LOCKED LINES) =====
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

    // default market = first available
    const defaultMarket = p.markets[0]?.market;
    const defaultLine = p.markets[0]?.line ?? null;

    const statId = `stat-${p.player_id}`;
    const lineViewId = `line-${p.player_id}`;
    const overId = `over-${p.player_id}`;
    const underId = `under-${p.player_id}`;

    const marketOptions = p.markets
      .map(m => `<option value="${m.market}" data-line="${m.line}">${labelForMarket(m.market)}</option>`)
      .join("");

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
        <strong id="${lineViewId}" class="locked-line">${defaultLine ?? "—"}</strong>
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

  // Wire up market -> line display updates
  playersWithProps.forEach((p) => {
    const sel = document.getElementById(`stat-${p.player_id}`);
    const lineEl = document.getElementById(`line-${p.player_id}`);
    if (!sel || !lineEl) return;
    sel.addEventListener("change", () => {
      const opt = sel.selectedOptions[0];
      const ln = opt?.getAttribute("data-line");
      lineEl.textContent = ln ?? "—";
    });
  });
}

function labelForMarket(market) {
  switch (market) {
    case "points": return "Points";
    case "rebounds": return "Rebounds";
    case "assists": return "Assists";
    case "pra": return "Pts+Reb+Ast";
    case "pts+reb": return "Pts+Reb";
    case "pts+ast": return "Pts+Ast";
    case "reb+ast": return "Reb+Ast";
    case "threes": return "3PM";
    case "blocks": return "Blocks";
    case "steals": return "Steals";
    case "stocks": return "Stocks (Blk+Stl)";
    default: return market;
  }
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
    const playerIdAttr = fs.dataset.playerId;
    const statSel = fs.querySelector("select[id^=stat-]");
    const ouRadio = [...fs.querySelectorAll('input[type="radio"]')].find(r => r.checked);

    if (!ouRadio || !statSel) continue; // only save selected picks

    // ids
    const gameExternal = window.__GAME_ID__;
    const playerExternal = Number(playerIdAttr || 0);

    // market & locked line from option
    const opt = statSel.selectedOptions[0];
    const market = (statSel.value || "points").toLowerCase();
    const line = opt ? parseFloat(opt.getAttribute("data-line") || "NaN") : NaN;

    if (!Number.isFinite(line)) {
      console.warn("Skipping pick with missing provider line", { playerExternal, market });
      continue;
    }

    const dir = String(ouRadio.value).toLowerCase();

    const body = {
      user_id: userId,

      // always include external numeric ids
      game_external_id: Number(gameExternal),
      player_external_id: Number(playerExternal),

      // include internal UUIDs *only if* they look like UUIDs (future-proof)
      ...(isUUID(gameExternal) ? { game_id: gameExternal } : {}),
      ...(isUUID(playerExternal) ? { player_id: playerExternal } : {}),

      // canonical fields expected by server
      stat_type: market,
      over_under: dir,
      market,
      direction: dir,

      // locked provider line
      line,
      value: line,
      line_source: "sportsdataio",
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
    // Load BoxScore (for header teams/time/status); prefer best-effort
    const box = await (async () => {
      try {
        const bs = await firstOk([
          `${API}/boxscore-or-fallback/${gameId}`,
          `${API}/boxscore/${gameId}`,
        ]);
        return bs.json || null;
      } catch {
        return null;
      }
    })();

    const home = qHome || box?.Game?.HomeTeam || "";
    const away = qAway || box?.Game?.AwayTeam || "";

    await loadGameHeader({
      home,
      away,
      start_time: box?.Game?.DateTime || null,
      status: box?.Game?.Status || "Scheduled",
    });

    // === Get Player Props (primary data for this page) ===
    const { json: propsRaw } = await firstOk([
      `${API}/player-props-or-fallback/${gameId}`,
      `${API}/player-props/${gameId}`,
      `${API}/props/${gameId}`,
    ]);

    const playersWithProps = normalizePlayerProps(propsRaw);

    if (!playersWithProps.length) {
      $("#player-lines").innerHTML = `<p class="error">No supported props (PTS/REB/AST) were found for this game.</p>`;
      return;
    }

    // Sort a little: by team, then by name
    playersWithProps.sort((a, b) =>
      (a.team || "").localeCompare(b.team || "") || (a.name || "").localeCompare(b.name || "")
    );

    renderPlayerLinesFromProps(playersWithProps);
    $("#pick-form").addEventListener("submit", submitPicks);
  } catch (err) {
    $("#player-lines").innerHTML = `<p class="error">Error loading game: ${err.message}</p>`;
    console.error("Error loading game:", err);
  }
}

document.addEventListener("DOMContentLoaded", boot);
