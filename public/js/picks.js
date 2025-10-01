// picks.js — uses DATA API for games/players, DB API for saving & listing picks

// ==== CONFIG ====
const DB   = (typeof window !== "undefined" && window.API_BASE_DB)   || (typeof window !== "undefined" && window.API_BASE) || "https://api.eocyber.net";
const DATA = (typeof window !== "undefined" && window.API_BASE_DATA) || "https://proxy.eocyber.net";

// Helpers
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const todayISO = () => new Date().toISOString().slice(0, 10);
const numOrNull = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const getUserId = () => {
  // support either {pm_user:{id}} or plain user_id
  try {
    const u = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (u && u.id) return String(u.id);
  } catch {}
  const s = localStorage.getItem("user_id");
  return s ? String(s) : null;
};

// Try to read common player/game id fields from DATA API objects
const readGameExternalId = g =>
  g?.GameID ?? g?.gameId ?? g?.id ?? g?.external_id ?? g?.ExternalGameID ?? null;

const readTeamAbbr = (g, which) => {
  // which = 'home'|'away'
  if (!g) return "";
  if (which === "home") return g.HomeTeam ?? g.homeTeam ?? g.home ?? g.Home ?? "";
  if (which === "away") return g.AwayTeam ?? g.awayTeam ?? g.away ?? g.Away ?? "";
  return "";
};

const readGameStart = g =>
  g?.DateTime ?? g?.dateTime ?? g?.StartTime ?? g?.start_time ?? "";

// For players, prefer external numeric ID
const readPlayerExternalId = p =>
  p?.PlayerID ?? p?.playerID ?? p?.player_id ?? p?.id ?? p?.external_id ?? p?.ExternalPlayerID ?? null;

const readPlayerName = p =>
  p?.Name ?? p?.name ?? [p?.FirstName ?? p?.first_name ?? "", p?.LastName ?? p?.last_name ?? ""].filter(Boolean).join(" ");

const readPlayerTeamAbbr = p =>
  p?.Team ?? p?.team ?? p?.TeamAbbr ?? p?.team_abbrev ?? p?.abbrev ?? "";

// ---- Helpers to read IDs from picks regardless of key names (tolerant + coerces strings) ----
const readPickGameExternalId = (p) => {
  const ex =
    p?.game_external_id ??
    p?.gameExternalId ??
    p?.external_game_id ??
    p?.ExternalGameID ??
    null;
  if (ex != null && Number.isFinite(Number(ex))) return Number(ex);

  // sometimes server may only return game_id; if it's numeric, treat as external id
  const g1 = p?.game_id ?? p?.gameId ?? p?.GameID ?? null;
  if (Number.isFinite(Number(g1))) return Number(g1);

  return null;
};

const readPickPlayerExternalId = (p) => {
  const ex =
    p?.player_external_id ??
    p?.playerExternalId ??
    p?.external_player_id ??
    p?.ExternalPlayerID ??
    null;
  if (ex != null && Number.isFinite(Number(ex))) return Number(ex);

  const p1 = p?.player_id ?? p?.playerId ?? p?.PlayerID ?? null;
  if (Number.isFinite(Number(p1))) return Number(p1);

  return null;
};

// ===== In-memory cache: players by external id (across all games) =====
const playerCache = new Map(); // key: playerExternalId -> { name, team }

// ===== Batch-enrich players by fetching all players for each game id =====
async function buildPlayerMapForGames(gameIds) {
  const toFetch = gameIds.filter(id => id != null);

  const urlsForGame = (gid) => ([
    `${DATA}/players?gameId=${encodeURIComponent(gid)}`,
    `${DATA}/players/by-game/${encodeURIComponent(gid)}`
  ]);

  const tasks = [];
  for (const gid of toFetch) {
    for (const url of urlsForGame(gid)) {
      tasks.push(
        fetch(url, { cache: "no-store" })
          .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
          .then(list => ({ gid, list }))
          .catch(() => null) // swallow and let other URL variant succeed
      );
    }
  }

  const results = await Promise.all(tasks);
  const seen = new Set();
  for (const r of results) {
    if (!r || !Array.isArray(r.list) || r.list.length === 0) continue;
    if (seen.has(r.gid)) continue;
    seen.add(r.gid);

    for (const p of r.list) {
      const pid  = readPlayerExternalId(p);
      const name = readPlayerName(p);
      const team = readPlayerTeamAbbr(p);
      if (pid != null && (!playerCache.has(pid) || !playerCache.get(pid)?.name)) {
        playerCache.set(pid, { name: name || "", team: team || "" });
      }
    }
  }
}

// ===== Fallback: fetch a single player by external id and cache it =====
async function fetchAndCachePlayer(pid) {
  if (pid == null) return null;
  if (playerCache.has(pid) && playerCache.get(pid)?.name) return playerCache.get(pid);

  const urls = [
    `${DATA}/players/${encodeURIComponent(pid)}`,
    `${DATA}/player/${encodeURIComponent(pid)}`,
    `${DATA}/api/player/${encodeURIComponent(pid)}`,
    `${DATA}/api/players/${encodeURIComponent(pid)}`
  ];

  for (const url of urls) {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) continue;
      const obj = await r.json();
      // obj might be a single player or an array with one player
      const p = Array.isArray(obj) ? obj[0] : obj;
      const name = readPlayerName(p) || `Player ${pid}`;
      const team = readPlayerTeamAbbr(p) || "";
      playerCache.set(pid, { name, team });
      return { name, team };
    } catch {}
  }

  // If all lookups fail, cache a minimal placeholder to avoid repeated fetches
  const fallback = { name: `Player ${pid}`, team: "" };
  playerCache.set(pid, fallback);
  return fallback;
}

// ==== LOAD GAMES (from DATA API) ====
async function loadGames() {
  const gameSelect = $("#game");
  gameSelect.innerHTML = `<option value="">Loading…</option>`;

  const date = todayISO();

  const urlsToTry = [
    `${DATA}/games/${date}`,
    `${DATA}/api/games?date=${encodeURIComponent(date)}`,
  ];

  let games = [];
  let lastErr = null;

  for (const url of urlsToTry) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      games = await res.json();
      if (Array.isArray(games)) break;
    } catch (e) {
      lastErr = e;
    }
  }

  if (!Array.isArray(games) || games.length === 0) {
    console.warn("No games from DATA API", lastErr);
    gameSelect.innerHTML = `<option value="">No games found for ${date}</option>`;
    return;
  }

  gameSelect.innerHTML = "";
  for (const g of games) {
    const id = readGameExternalId(g);
    if (id == null) continue;
    const opt = document.createElement("option");
    const away = readTeamAbbr(g, "away") || "AWY";
    const home = readTeamAbbr(g, "home") || "HME";
    const start = readGameStart(g);
    opt.value = String(id);
    opt.textContent = `${away} @ ${home}${start ? ` (${start})` : ""}`;
    gameSelect.appendChild(opt);
  }

  await loadPlayersForSelectedGame();
}

// ==== LOAD PLAYERS FOR SELECTED GAME (prefer DATA API, fallback DB API) ====
async function loadPlayersForSelectedGame() {
  const playerSelect = $("#player");
  const gameId = $("#game")?.value;
  playerSelect.innerHTML = `<option value="">Loading…</option>`;

  if (!gameId) {
    playerSelect.innerHTML = `<option value="">Select a game first</option>`;
    return;
  }

  const urlsToTry = [
    `${DATA}/players?gameId=${encodeURIComponent(gameId)}`,
    `${DATA}/players/by-game/${encodeURIComponent(gameId)}`,
    `${DB}/api/players?gameId=${encodeURIComponent(gameId)}`
  ];

  let players = [];
  let lastErr = null;

  for (const url of urlsToTry) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      players = await res.json();
      if (Array.isArray(players)) break;
    } catch (e) {
      lastErr = e;
    }
  }

  if (!Array.isArray(players) || players.length === 0) {
    console.warn("No players for game", gameId, lastErr);
    playerSelect.innerHTML = `<option value="">No players found for this game</option>`;
    return;
  }

  playerSelect.innerHTML = "";
  for (const p of players) {
    const pid = readPlayerExternalId(p);
    if (pid == null) continue;
    const name = readPlayerName(p) || `Player ${pid}`;
    const team = readPlayerTeamAbbr(p);
    const opt = document.createElement("option");
    opt.value = String(pid);
    opt.textContent = `${name}${team ? ` (${team})` : ""}`;
    playerSelect.appendChild(opt);
  }

  // also warm the playerCache for this game
  await buildPlayerMapForGames([Number(gameId)]);
}

// ==== SUBMIT PICK (to DB API using EXTERNAL IDs) ====
$("#picks-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const userId = getUserId();
  if (!userId) {
    alert("⚠️ You must be logged in to make picks.");
    location.href = "login.html";
    return;
  }

  const gameExternalId   = numOrNull($("#game")?.value);
  const playerExternalId = numOrNull($("#player")?.value);
  const statType         = $("#stat_type")?.value || "points";
  const lineVal          = numOrNull($("#line")?.value); // optional for now
  const overUnder        = $$("input[name=over_under]").find(r => r.checked)?.value;

  if (!gameExternalId || !playerExternalId || !overUnder) {
    alert("Please choose a game, player, and Over/Under.");
    return;
  }

  const body = {
    user_id: userId,
    game_external_id: gameExternalId,
    player_external_id: playerExternalId,
    stat_type: statType,
    over_under: overUnder,
    line: lineVal, // may be null
  };

  try {
    const res = await fetch(`${DB}/api/picks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) {
      alert("✅ Pick saved! ID: " + data.pick_id);
      await loadUserPicks();
    } else {
      console.error("Failed to save pick:", res.status, data);
      alert("❌ Error: " + (data?.error || `HTTP ${res.status}`));
    }
  } catch (err) {
    console.error("Submit pick error:", err);
    alert("❌ Network error");
  }
});

// ==== LOAD USER'S SAVED PICKS (from DB API) ====
// Enrich with player names/teams via DATA API by fetching players for each game,
// and fall back to single-player lookup if needed.
async function loadUserPicks() {
  const userId = getUserId();
  const list = $("#user-picks");
  if (!userId || !list) return;

  try {
    const res = await fetch(`${DB}/api/picks/${encodeURIComponent(userId)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const picks = await res.json();

    list.innerHTML = "";

    if (!Array.isArray(picks) || picks.length === 0) {
      list.innerHTML = "<li>No picks yet.</li>";
      return;
    }

    // Gather unique game ids for by-game warmup
    const uniqueGameIds = [...new Set(
      picks.map(p => readPickGameExternalId(p)).filter(Boolean)
    )];
    await buildPlayerMapForGames(uniqueGameIds);

    // Also gather any player ids still missing in cache and try one-by-one
    const missingPids = [...new Set(
      picks.map(readPickPlayerExternalId).filter(pid => pid != null && !playerCache.has(pid))
    )];
    if (missingPids.length) {
      await Promise.all(missingPids.map(pid => fetchAndCachePlayer(pid)));
    }

    // Render
    for (const p of picks) {
      const stat    = ((p.market ?? p.stat_type) || "").toString().toUpperCase();
      const line    = ((p.value  ?? p.line)      ?? "").toString();
      const dir     = ((p.direction ?? p.over_under) || "").toString().toUpperCase();
      const created = p.created_at ? new Date(p.created_at).toLocaleString() : "";

      const gameId  = readPickGameExternalId(p) ?? "";
      const pid     = readPickPlayerExternalId(p);
      const meta    = pid ? (playerCache.get(pid) || { name: "", team: "" }) : { name: "", team: "" };
      const name    = meta.name || (pid ? `Player ${pid}` : "");
      const team    = meta.team || "";

      const li = document.createElement("li");
      li.textContent = [
        gameId && `Game ${gameId}`,
        name && team ? `${name} (${team})` : name || (pid ? `Player ${pid}` : ""),
        stat && `${stat} ${dir} ${line}`.trim(),
        created && `@ ${created}`
      ].filter(Boolean).join(" | ");
      list.appendChild(li);
    }
  } catch (err) {
    console.error("Failed to load user picks:", err);
    list.innerHTML = `<li class="error">Couldn't load picks (${err.message})</li>`;
  }
}

// ==== WIRE EVENTS ====
document.addEventListener("DOMContentLoaded", () => {
  $("#game")?.addEventListener("change", loadPlayersForSelectedGame);
  loadGames();
  loadUserPicks();
});