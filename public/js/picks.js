// js/picks.js — render picks in Active/Past tabs as CARDS, enriched with player name & team
// Adds 24h fallback: if a pick is older than 24h (by created_at), it goes to Past.

console.log("[picks.js] LIVE (cards+tabs+24h-fallback) —", new Date().toISOString());

// =====================
// CONFIG
// =====================
const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
const DB = APP_API?.replace(/\/api$/, "") || (IS_LOCAL ? "http://localhost:5000" : "https://api.eocyber.net");
const DATA = IS_LOCAL ? "http://localhost:8080" : "https://proxy.eocyber.net";

// =====================
/* DOM Nodes */
// =====================
const statusEl     = document.getElementById("status");
const refreshBtn   = document.getElementById("refresh-btn");

// Panels + wrappers
const panelActive  = document.getElementById("active");
const panelPast    = document.getElementById("past");
const activeWrap   = document.getElementById("active-picks");
const pastWrap     = document.getElementById("past-picks");

// Tabs
const tabActive    = document.getElementById("tab-active");
const tabPast      = document.getElementById("tab-past");

// (Legacy root if needed later — not used for rendering now but kept for parity)
const legacyRoot   = document.getElementById("picks-root"); // cards
const legacyList   = document.getElementById("user-picks"); // unused list

// =====================
// HELPERS
// =====================
const $  = (sel, r=document) => r.querySelector(sel);
const $$ = (sel, r=document) => [...r.querySelectorAll(sel)];
const fmtTS = (v) => v ? new Date(v).toLocaleString() : "";

/** Current user id from localStorage */
function getUserId() {
  try {
    const u = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (u && u.id) return String(u.id);
  } catch {}
  const s = localStorage.getItem("user_id");
  return s ? String(s) : null;
}

// Tolerant id readers (keep original flexibility)
const readPickGameExternalId = (p) =>
  p?.game_external_id ?? p?.gameExternalId ?? p?.external_game_id ?? p?.ExternalGameID ??
  (Number.isFinite(Number(p?.game_id)) ? Number(p.game_id) : null) ??
  (Number.isFinite(Number(p?.gameId)) ? Number(p.gameId) : null) ?? null;

const readPickPlayerExternalId = (p) =>
  p?.player_external_id ?? p?.playerExternalId ?? p?.external_player_id ?? p?.ExternalPlayerID ??
  (Number.isFinite(Number(p?.player_id)) ? Number(p.player_id) : null) ??
  (Number.isFinite(Number(p?.playerId)) ? Number(p.playerId) : null) ?? null;

// Tolerant roster readers
const pId   = (pl) => pl?.PlayerID ?? pl?.playerID ?? pl?.player_id ?? pl?.id ?? pl?.ExternalPlayerID ?? null;
const pName = (pl) => pl?.Name ?? pl?.name ?? [pl?.FirstName ?? pl?.first_name ?? "", pl?.LastName ?? pl?.last_name ?? ""].filter(Boolean).join(" ");
const pTeam = (pl) => pl?.Team ?? pl?.team ?? pl?.TeamAbbr ?? pl?.abbrev ?? "";

// Case-normalize utility
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

// =====================
// CACHES
// =====================
const rosterByGame = new Map();  // gid -> array<player>
const gameMetaById = new Map();  // gid -> { status, start }

// =====================
// DATA FETCHERS
// =====================

/**
 * Fetch roster for a given game id from your proxy.
 * Keeps original contract: GET /players?gameId=GID -> array
 */
async function fetchRosterForGame(gid) {
  if (!gid) return [];
  if (rosterByGame.has(gid)) return rosterByGame.get(gid);

  const url = `${DATA}/players?gameId=${encodeURIComponent(gid)}`;
  try {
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

/**
 * Fetch BoxScore/Meta for game to determine status and start time.
 * Uses /boxscore-or-fallback first (same domain as game page).
 */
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

/**
 * Consider a game "past" if:
 *  1) Status includes "FINAL", OR
 *  2) We have a start and now > start + 4h, OR
 *  3) (Fallback) The pick itself is older than 24h (created_at)
 */
function isGamePast(meta, createdAt) {
  const s = (meta?.status || "").toLowerCase();
  if (s.includes("final")) return true;

  if (meta?.start instanceof Date && !isNaN(meta.start)) {
    const endGuess = new Date(meta.start.getTime() + 4 * 60 * 60 * 1000); // 4 hours
    if (Date.now() > endGuess.getTime()) return true;
  }

  // 24h fallback by pick timestamp
  if (createdAt) {
    const created = new Date(createdAt);
    if (!isNaN(created)) {
      const cutoff = new Date(created.getTime() + 24 * 60 * 60 * 1000);
      if (Date.now() > cutoff.getTime()) return true;
    }
  }
  return false;
}

// =====================
// ENRICH PICKS
// =====================
async function enrichPicks(picks) {
  // Gather all relevant game ids once
  const gids = [...new Set(picks.map(readPickGameExternalId).filter(Boolean))];

  // Preload rosters + meta concurrently
  await Promise.all([
    ...gids.map(fetchRosterForGame),
    ...gids.map(fetchGameMeta),
  ]);

  // Attach display fields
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
        name = `Player ${pid}`;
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

// =====================
// RENDER
// =====================

/** Standard card used for both buckets (matches index cards styling) */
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

/** Generic empty card message */
function emptyCard(text){
  return `
    <div class="card">
      <h3>${text}</h3>
      <p><a href="index.html">Make your next pick →</a></p>
    </div>
  `;
}

/** Render both buckets */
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

// =====================
/* LOAD FLOW */
// =====================
async function loadPicks() {
  const uid = getUserId();
  if (!uid) {
    activeWrap.innerHTML = `<div class="card"><h3>⚠️ You must be logged in to see your picks.</h3><p><a href="login.html">Log in</a></p></div>`;
    pastWrap.innerHTML = "";
    if (statusEl) statusEl.textContent = "Not logged in";
    return;
  }

  // Busy state
  [activeWrap, pastWrap].forEach(el => el.setAttribute("aria-busy", "true"));
  if (statusEl) statusEl.textContent = "Loading…";

  try {
    const res = await fetch(`${DB}/api/picks/${encodeURIComponent(uid)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();

    const enriched = Array.isArray(rows) && rows.length ? await enrichPicks(rows) : [];

    const active = [];
    const past   = [];
    for (const it of enriched) {
      if (isGamePast(it._meta, it.created)) past.push(it);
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

// =====================
// TABS (robust; honors hash and updates ARIA)
// =====================
function showPanel(targetId){
  const target = targetId || "#active";
  const isActive = target === "#active";

  // Toggle hidden attribute (CSS must respect [hidden])
  panelActive.hidden = !isActive;
  panelPast.hidden   =  isActive;

  // Update tab appearance + ARIA
  tabActive.classList.toggle("is-active", isActive);
  tabPast.classList.toggle("is-active", !isActive);
  tabActive.setAttribute("aria-selected", isActive ? "true" : "false");
  tabPast.setAttribute("aria-selected", !isActive ? "true" : "false");
}

function setupTabs(){
  // Clicks
  [tabActive, tabPast].forEach(tab => {
    tab?.addEventListener("click", (e) => {
      e.preventDefault();
      const href = tab.getAttribute("href") || "#active";
      // Keep hash synced (optional)
      history.replaceState(null, "", href);
      showPanel(href);
    });
  });

  // Hash routing (optional)
  window.addEventListener("hashchange", () => {
    const h = location.hash === "#past" ? "#past" : "#active";
    showPanel(h);
  });

  // Initial panel based on hash
  const initial = location.hash === "#past" ? "#past" : "#active";
  showPanel(initial);
}

// =====================
// EVENTS
// =====================
if (refreshBtn) refreshBtn.addEventListener("click", loadPicks);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadPicks();
});

// Kick off
document.addEventListener("DOMContentLoaded", () => {
  setupTabs();
  loadPicks();
});
