// js/picks.js — Picks page with Active/Past tabs + cards

console.log("[picks.js] LIVE —", new Date().toISOString());

// ==== CONFIG ====
const DB   = (typeof window !== "undefined" && window.API_BASE_DB)   || (typeof window !== "undefined" && window.API_BASE) || "https://api.eocyber.net";
const DATA = (typeof window !== "undefined" && window.API_BASE_DATA) || "https://proxy.eocyber.net";

// ==== DOM ====
const activeWrap = document.getElementById("active-picks");
const pastWrap   = document.getElementById("past-picks");
const statusEl   = document.getElementById("status");
const refreshBtn = document.getElementById("refresh-btn");

// Panels
const panelActive = document.getElementById("active");
const panelPast   = document.getElementById("past");

// ==== HELPERS ====
const $  = (sel, r=document) => r.querySelector(sel);
const $$ = (sel, r=document) => [...r.querySelectorAll(sel)];
const fmtTS = (v) => v ? new Date(v).toLocaleString() : "";

function getUserId() {
  try {
    const u = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (u && u.id) return String(u.id);
  } catch {}
  const s = localStorage.getItem("user_id");
  return s ? String(s) : null;
}

// tolerant pick id readers
const readPickGameExternalId = (p) =>
  p?.game_external_id ?? p?.gameExternalId ?? p?.external_game_id ?? p?.ExternalGameID ??
  (Number.isFinite(Number(p?.game_id)) ? Number(p.game_id) : null) ??
  (Number.isFinite(Number(p?.gameId)) ? Number(p.gameId) : null) ?? null;

const readPickPlayerExternalId = (p) =>
  p?.player_external_id ?? p?.playerExternalId ?? p?.external_player_id ?? p?.ExternalPlayerID ??
  (Number.isFinite(Number(p?.player_id)) ? Number(p.player_id) : null) ??
  (Number.isFinite(Number(p?.playerId)) ? Number(p.playerId) : null) ?? null;

// tolerant DATA player readers
const pId   = (pl) => pl?.PlayerID ?? pl?.playerID ?? pl?.player_id ?? pl?.id ?? pl?.ExternalPlayerID ?? null;
const pName = (pl) => pl?.Name ?? pl?.name ?? [pl?.FirstName ?? pl?.first_name ?? "", pl?.LastName ?? pl?.last_name ?? ""].filter(Boolean).join(" ");
const pTeam = (pl) => pl?.Team ?? pl?.team ?? pl?.TeamAbbr ?? pl?.abbrev ?? "";

// ==== CACHES ====
const rosterByGame = new Map();   // gid -> array of players
const gameMetaById = new Map();   // gid -> { status, start }

// ---- fetch roster used for enrichment (by game)
async function fetchRosterForGame(gid) {
  if (!gid) return [];
  if (rosterByGame.has(gid)) return rosterByGame.get(gid);
  try {
    // your backend supports /players?gameId=<gid> from earlier work
    const url = `${DATA}/players?gameId=${encodeURIComponent(gid)}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.json();
    const roster = Array.isArray(arr) ? arr : [];
    rosterByGame.set(gid, roster);
    return roster;
  } catch (e) {
    console.warn("[picks] roster fetch failed", gid, e.message);
    rosterByGame.set(gid, []);
    return [];
  }
}

// ---- fetch box score/meta to determine game status
async function fetchGameMeta(gid) {
  if (!gid) return { status: "", start: null };
  if (gameMetaById.has(gid)) return gameMetaById.get(gid);

  try {
    const res = await fetch(`${DATA}/boxscore-or-fallback/${encodeURIComponent(gid)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const box = await res.json();
    const status = String(box?.Game?.Status || "").trim();
    const start  = box?.Game?.DateTime ? new Date(box.Game.DateTime) : null;
    const meta   = { status, start };
    gameMetaById.set(gid, meta);
    return meta;
  } catch (e) {
    console.warn("[picks] game meta fetch failed", gid, e.message);
    const meta = { status: "", start: null };
    gameMetaById.set(gid, meta);
    return meta;
  }
}

// ---- classify game as past if Final OR start+4h < now
function isGamePast(meta) {
  const s = (meta?.status || "").toLowerCase();
  if (s.includes("final")) return true;
  if (meta?.start instanceof Date && !isNaN(meta.start)) {
    const endGuess = new Date(meta.start.getTime() + 4 * 60 * 60 * 1000); // 4h
    return Date.now() > endGuess.getTime();
  }
  return false;
}

// ==== ENRICH ====
async function enrichPicks(picks) {
  // unique game ids
  const gids = [...new Set(picks.map(readPickGameExternalId).filter(Boolean))];

  // pull rosters + meta in parallel
  await Promise.all([
    ...gids.map(fetchRosterForGame),
    ...gids.map(fetchGameMeta),
  ]);

  // attach name/team and meta
  return picks.map((p) => {
    const gid = readPickGameExternalId(p);
    const pid = readPickPlayerExternalId(p);
    let name = "", team = "";

    if (gid && pid != null) {
      const roster = rosterByGame.get(gid) || [];
      const hit = roster.find(pl => Number(pId(pl)) === Number(pid));
      if (hit) {
        name = pName(hit) || `Player ${pid}`;
        team = pTeam(hit) || "";
      } else {
        name = `Player ${pid}`; // fallback
      }
    }

    const stat = ((p.market ?? p.stat_type) || "").toString().toUpperCase();
    const dir  = ((p.direction ?? p.over_under) || "").toString().toUpperCase();
    const line = ((p.value ?? p.line) ?? "").toString();

    const meta = gameMetaById.get(gid) || { status: "", start: null };

    return {
      raw: p,
      gameId: gid || "",
      playerId: pid ?? "",
      name, team,
      stat, dir, line,
      created: p.created_at || null,
      _meta: meta,
    };
  });
}

// ==== RENDER ====
function emptyCard(text = "You don’t have any picks yet.") {
  return `
    <div class="card">
      <h3>${text}</h3>
      <p><a href="index.html">Make your next pick →</a></p>
    </div>
  `;
}

function pickCard(it){
  return `
    <div class="card">
      <h3>${it.stat || "—"} • ${it.dir || "—"} ${it.line || ""}</h3>
      <p>${it.name || "—"}${it.team ? ` <span class="badge">${it.team}</span>` : ""}</p>
      <p class="muted" style="margin-top:6px;">
        ${it.gameId ? `Game: ${it.gameId}` : "Game: —"}${it.created ? ` • Saved: ${fmtTS(it.created)}` : ""}
      </p>
    </div>
  `;
}

function renderBuckets(activeItems, pastItems){
  // Active
  if (!activeItems.length) {
    activeWrap.innerHTML = emptyCard("No active picks.");
  } else {
    activeWrap.innerHTML = activeItems.map(pickCard).join("");
  }
  // Past
  if (!pastItems.length) {
    pastWrap.innerHTML = emptyCard("No past picks yet.");
  } else {
    pastWrap.innerHTML = pastItems.map(pickCard).join("");
  }
}

// ==== LOAD FLOW ====
async function loadPicks() {
  const uid = getUserId();
  if (!uid) {
    activeWrap.innerHTML = `<div class="card"><h3>⚠️ You must be logged in to see your picks.</h3><p><a href="login.html">Log in</a></p></div>`;
    pastWrap.innerHTML = "";
    if (statusEl) statusEl.textContent = "Not logged in";
    return;
  }

  // busy state
  [activeWrap, pastWrap].forEach(el => el.setAttribute("aria-busy", "true"));
  if (statusEl) statusEl.textContent = "Loading…";

  try {
    const res = await fetch(`${DB}/api/picks/${encodeURIComponent(uid)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();

    const enriched = Array.isArray(rows) && rows.length ? await enrichPicks(rows) : [];

    // classify
    const active = [];
    const past   = [];
    for (const it of enriched) {
      if (isGamePast(it._meta)) past.push(it);
      else active.push(it);
    }

    renderBuckets(active, past);
    if (statusEl) statusEl.textContent = "Up to date";
  } catch (e) {
    console.error("Failed to load picks:", e);
    activeWrap.innerHTML = `<div class="card"><h3>Couldn’t load your picks</h3><p class="muted">${e.message}</p></div>`;
    pastWrap.innerHTML = "";
    if (statusEl) statusEl.textContent = "Error";
  } finally {
    [activeWrap, pastWrap].forEach(el => el.removeAttribute("aria-busy"));
  }
}

// ==== TABS ====
function setupTabs(){
  const tabs = $$(".tabs [role=tab]");
  const panels = [panelActive, panelPast];

  const showPanel = (id) => {
    panels.forEach(p => {
      const isTarget = `#${p.id}` === id;
      p.hidden = !isTarget;
    });
    tabs.forEach(t => {
      const isTarget = t.getAttribute("href") === id;
      t.classList.toggle("is-active", isTarget);
      t.setAttribute("aria-selected", isTarget ? "true" : "false");
    });
  };

  tabs.forEach(tab => {
    tab.addEventListener("click", (e) => {
      e.preventDefault();
      const target = tab.getAttribute("href") || "#active";
      showPanel(target);
    });
  });

  // default to Active
  showPanel("#active");
}

// ==== EVENTS ====
if (refreshBtn) refreshBtn.addEventListener("click", loadPicks);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadPicks();
});

// Kick off
document.addEventListener("DOMContentLoaded", () => {
  setupTabs();
  loadPicks();
});