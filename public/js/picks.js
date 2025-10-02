// js/picks.js — render picks as CARDS, enriched with player name & team

console.log("[picks.js] LIVE (cards) —", new Date().toISOString());

// ==== CONFIG ====
const DB   = (typeof window !== "undefined" && window.API_BASE_DB)   || (typeof window !== "undefined" && window.API_BASE) || "https://api.eocyber.net";
const DATA = (typeof window !== "undefined" && window.API_BASE_DATA) || "https://proxy.eocyber.net";

// ==== DOM ====
const root     = document.getElementById("picks-root");
const statusEl = document.getElementById("status");
const refresh  = document.getElementById("refresh-btn");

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

  // Use the SAME endpoint your home page uses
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

// ==== ENRICH ====
async function enrichPicks(picks) {
  // get all unique game ids we can enrich
  const gids = [...new Set(picks.map(readPickGameExternalId).filter(Boolean))];
  await Promise.all(gids.map(fetchRosterForGame));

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
      created: p.created_at || null,
    };
  });
}

// ==== RENDER (CARDS) ====
function renderEmpty() {
  root.innerHTML = `
    <div class="card empty">
      <p>You don’t have any picks yet.</p>
      <p><a href="index.html">Make your first pick →</a></p>
    </div>
  `;
}

function renderCards(items) {
  root.innerHTML = items.map(it => `
    <div class="card">
      <h3>${it.stat || "—"} • ${it.dir || "—"} ${it.line || ""}</h3>
      <p>${it.name || "—"}${it.team ? ` <span class="badge">${it.team}</span>` : ""}</p>
      <p class="muted">
        ${it.gameId ? `Game: ${it.gameId}` : "Game: —"} • ${it.created ? fmtTS(it.created) : ""}
      </p>
    </div>
  `).join("");
}

// ==== LOAD FLOW ====
async function loadPicks() {
  const uid = getUserId();
  if (!uid) {
    root.innerHTML = `<p class="error">⚠️ You must be logged in to see your picks. <a href="login.html">Log in</a>.</p>`;
    if (statusEl) statusEl.textContent = "Not logged in";
    return;
  }

  root.setAttribute("aria-busy", "true");
  if (statusEl) statusEl.textContent = "Loading…";

  try {
    const res = await fetch(`${DB}/api/picks/${encodeURIComponent(uid)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();

    if (!Array.isArray(rows) || rows.length === 0) {
      renderEmpty();
    } else {
      const enriched = await enrichPicks(rows);
      renderCards(enriched);
    }

    if (statusEl) statusEl.textContent = "Up to date";
  } catch (e) {
    console.error("Failed to load picks:", e);
    root.innerHTML = `<p class="error">Couldn’t load your picks (${e.message}).</p>`;
    if (statusEl) statusEl.textContent = "Error";
  } finally {
    root.removeAttribute("aria-busy");
  }
}

// ==== EVENTS ====
if (refresh) refresh.addEventListener("click", loadPicks);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadPicks();
});

// Kick off
document.addEventListener("DOMContentLoaded", loadPicks);