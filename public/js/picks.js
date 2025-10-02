// ==== LOAD USER'S SAVED PICKS (from DB API) ====
// Enrich by calling the SAME DATA endpoint as home/index: /players?gameId=<id>
async function loadUserPicks() {
  const userId = getUserId();
  const list = $("#user-picks");
  if (!userId || !list) return;

  // small per-page cache of game rosters (raw arrays)
  const rosterByGame = new Map(); // gameId -> array of players

  // tolerant player id reader
  const pickPid = (p) => {
    const v =
      p?.player_external_id ??
      p?.playerExternalId ??
      p?.external_player_id ??
      p?.ExternalPlayerID ??
      p?.player_id ??
      p?.playerId ??
      p?.PlayerID ??
      null;
    return v != null ? Number(v) : null;
  };

  // tolerant game id reader (external preferred)
  const pickGid = (p) => {
    const ex =
      p?.game_external_id ??
      p?.gameExternalId ??
      p?.external_game_id ??
      p?.ExternalGameID ??
      null;
    if (ex != null) return Number(ex);
    const g = p?.game_id ?? p?.gameId ?? p?.GameID ?? null;
    return g != null ? Number(g) : null;
  };

  // read fields from DATA players
  const pId   = (pl) => pl?.PlayerID ?? pl?.player_id ?? pl?.id ?? pl?.ExternalPlayerID ?? null;
  const pName = (pl) => pl?.Name ?? [pl?.FirstName ?? "", pl?.LastName ?? ""].filter(Boolean).join(" ");
  const pTeam = (pl) => pl?.Team ?? pl?.team ?? pl?.TeamAbbr ?? pl?.abbrev ?? "";

  try {
    // fetch picks from DB API
    const res = await fetch(`${DB}/api/picks/${encodeURIComponent(userId)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const picks = await res.json();

    list.innerHTML = "";

    if (!Array.isArray(picks) || picks.length === 0) {
      list.innerHTML = "<li>No picks yet.</li>";
      return;
    }

    // build unique game list
    const gameIds = [...new Set(picks.map(pickGid).filter(Boolean))];

    // fetch rosters for each game (once) from the SAME endpoint as home
    await Promise.all(gameIds.map(async (gid) => {
      if (rosterByGame.has(gid)) return;
      try {
        const r = await fetch(`${DATA}/players?gameId=${encodeURIComponent(gid)}`, { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const arr = await r.json();
        rosterByGame.set(gid, Array.isArray(arr) ? arr : []);
      } catch {
        rosterByGame.set(gid, []); // avoid refetch loops
      }
    }));

    // render each pick using roster lookup
    for (const p of picks) {
      const gid     = pickGid(p);
      const pid     = pickPid(p);
      const stat    = ((p.market ?? p.stat_type) || "").toString().toUpperCase();
      const line    = ((p.value  ?? p.line)      ?? "").toString();
      const dir     = ((p.direction ?? p.over_under) || "").toString().toUpperCase();
      const created = p.created_at ? new Date(p.created_at).toLocaleString() : "";

      let name = "";
      let team = "";

      if (gid && pid != null) {
        const roster = rosterByGame.get(gid) || [];
        // fast search; SportsDataIO arrays aren’t huge
        const hit = roster.find(pl => Number(pId(pl)) === Number(pid));
        if (hit) {
          name = pName(hit) || `Player ${pid}`;
          team = pTeam(hit) || "";
        } else {
          name = `Player ${pid}`; // fallback
        }
      }

      const li = document.createElement("li");
      li.textContent = [
        gid && `Game ${gid}`,
        name && team ? `${name} (${team})` : (name || (pid != null ? `Player ${pid}` : "")),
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