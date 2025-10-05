// js/picks.js — render picks as CARDS, split into Active / Past via game status or time

console.log("[picks.js] LIVE (cards+tabs) —", new Date().toISOString());

// ==== CONFIG ====
const DB   = (typeof window !== "undefined" && window.API_BASE_DB)   || (typeof window !== "undefined" && window.API_BASE) || "https://api.eocyber.net";
const DATA = (typeof window !== "undefined" && window.API_BASE_DATA) || "https://proxy.eocyber.net";

// If we can't fetch game metadata, anything older than this threshold is considered "Past"
const NO_META_AGE_MS = 24 * 60 * 60 * 1000; // 24h

// ==== DOM ====
const activeRoot = document.getElementById("active-picks");
const pastRoot   = document.getElementById("past-picks");
const statusEl   = document.getElementById("status");
const refreshBtn = document.getElementById("refresh-btn");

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

// ==== ROSTER CACHE (per game) ====
const rosterByGame = new Map(); // gid -> array of players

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

// ==== GAME META CACHE ====
const gameMetaById = new Map(); // gid -> Game { DateTime, Status, HomeTeam, AwayTeam }

async function fetchGameMeta(gid) {
  if (!gid) return null;
  if (gameMetaById.has(gid)) return gameMetaById.get(gid);

  const tryUrls = [
    `${DATA}/boxscore/${encodeURIComponent(gid)}`,
    `${DATA}/boxscore-or-fallback/${encodeURIComponent(gid)}`
  ];

  for (const url of tryUrls) {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) continue;
      const payload = await r.json();
      const game = payload?.Game || null;
      if (game) {
        gameMetaById.set(gid, game);
        return game;
      }
    } catch {}
  }

  gameMetaById.set(gid, null);
  return null;
}

// Decide if a game is "over" using metadata
function isGameOver(gameMeta) {
  const status = String(gameMeta?.Status || "").toLowerCase();
  if (
    status.includes("final") ||
    status.includes("complete") ||
    status === "closed" ||
    status === "end" ||
    status.includes("postponed") ||
    status.includes("canceled") ||
    status.includes("cancelled")
  ) return true;

  // Fallback heuristic when we DO have a start time: > 4 hours since tip
  const start = Date.parse(gameMeta?.DateTime || "");
  if (Number.isFinite(start)) {
    const FOUR_HOURS = 4 * 60 * 60 * 1000;
    if (Date.now() - start > FOUR_HOURS) return true;
  }
  return false;
}

// When there is NO metadata at all, fall back to pick age
function isLikelyPastByAge(createdAt) {
  const t = Date.parse(createdAt || "");
  if (!Number.isFinite(t)) return false;
  return (Date.now() - t) > NO_META_AGE_MS;
}

// Concurrency-limited runner
async function runLimited(items, limit, worker) {
  const ret = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async function run() {
    while (idx < items.length) {
      const my = idx++;
      ret[my] = await worker(items[my], my).catch(() => null);
    }
  });
  await Promise.all(runners);
  return ret;
}

// ==== ENRICH ====
async function enrichPicks(picks) {
  const gids = [...new Set(picks.map(readPickGameExternalId).filter(Boolean))];

  // fetch both roster + game meta in parallel, limited concurrency
  await runLimited(gids, 4, async (gid) => {
    await Promise.all([fetchRosterForGame(gid), fetchGameMeta(gid)]);
  });

  // attach name/team if we can find the player in the roster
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

    return {
      gameId: gid || "",
      playerId: pid ?? "",
      name, team,
      stat, dir, line,
      created: p.created_at || null, // used for age-based fallback
    };
  });
}

// ==== RENDER (CARDS) ====
function renderEmpty(targetEl, message = "You don’t have any picks yet.") {
  targetEl.innerHTML = `
    <div class="card empty">
      <p>${message}</p>
      <p><a href="index.html">Make your first pick →</a></p>
    </div>
  `;
}

function renderCards(targetEl, items) {
  targetEl.innerHTML = items.map(it => `
    <div class="card">
      <h3>${it.stat || "—"} • ${it.dir || "—"} ${it.line || ""}</h3>
      <p>${it.name || "—"}${it.team ? ` <span class="badge">${it.team}</span>` : ""}</p>
      <p class="muted">
        ${it.gameId ? `Game: ${it.gameId}` : "Game: —"}${it.created ? ` • ${fmtTS(it.created)}` : ""}
      </p>
    </div>
  `).join("");
}

// ==== TABS ====
function setupTabs() {
  const tabs = $$(".tabs [role=tab]");
  const panels = $$("[role=tabpanel]");
  if (!tabs.length || !panels.length) return;

  tabs.forEach((tab) => {
    tab.addEventListener("click", (e) => {
      e.preventDefault();
      const target = tab.getAttribute("href"); // #active or #past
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

// ==== LOAD FLOW ====
async function fetchUserPicks(uid) {
  const url = `${DB}/api/picks/${encodeURIComponent(uid)}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function loadPicks() {
  const uid = getUserId();
  if (!uid) {
    if (activeRoot) activeRoot.innerHTML = `<p class="error">⚠️ You must be logged in to see your picks. <a href="login.html">Log in</a>.</p>`;
    if (pastRoot)   pastRoot.innerHTML   = "";
    if (statusEl) statusEl.textContent = "Not logged in";
    return;
  }

  if (statusEl) statusEl.textContent = "Loading…";
  if (activeRoot) activeRoot.setAttribute("aria-busy", "true");
  if (pastRoot)   pastRoot.setAttribute("aria-busy", "true");

  try {
    // 1) Load picks
    const rows = await fetchUserPicks(uid);

    if (!rows.length) {
      renderEmpty(activeRoot);
      pastRoot.innerHTML = "";
      if (statusEl) statusEl.textContent = "Up to date";
      return;
    }

    // 2) Enrich (names/teams) and ensure metas are cached
    const enriched = await enrichPicks(rows);

    // 3) Bucketize using game meta if available; otherwise age fallback
    const active = [];
    const past = [];
    for (const it of enriched) {
      const meta = gameMetaById.get(it.gameId);
      const over = meta ? isGameOver(meta) : isLikelyPastByAge(it.created);
      (over ? past : active).push(it);
    }

    // 4) Render
    if (!active.length) renderEmpty(activeRoot, "No active picks.");
    else renderCards(activeRoot, active);

    if (!past.length) pastRoot.innerHTML = `<div class="card empty"><p>No past picks yet.</p></div>`;
    else renderCards(pastRoot, past);

    if (statusEl) statusEl.textContent = "Up to date";
  } catch (e) {
    console.error("Failed to load picks:", e);
    if (activeRoot) activeRoot.innerHTML = `<p class="error">Couldn’t load your picks (${e.message}).</p>`;
    if (pastRoot)   pastRoot.innerHTML   = "";
    if (statusEl) statusEl.textContent = "Error";
  } finally {
    if (activeRoot) activeRoot.removeAttribute("aria-busy");
    if (pastRoot)   pastRoot.removeAttribute("aria-busy");
  }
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