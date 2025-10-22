// /js/locker.js
(function () {
  const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const API_BASE = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

  const API = {
    getUserId() {
      try {
        const u = JSON.parse(localStorage.getItem("pm_user") || "null");
        if (u && u.id) return u.id;
      } catch {}
      return localStorage.getItem("user_id") || null;
    },
    async loadUserPacks(uid) {
      const res = await fetch(`${API_BASE}/user/packs/${encodeURIComponent(uid)}`);
      return res.ok ? res.json() : [];
    },
    async loadUserCards(uid) {
      const res = await fetch(`${API_BASE}/user/cards/${encodeURIComponent(uid)}`);
      return res.ok ? res.json() : [];
    },
    async openSealed(packId) {
      const uid = this.getUserId();
      if (!uid) throw new Error("No user logged in");
      const res = await fetch(`${API_BASE}/packs/open-sealed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: uid, user_pack_id: packId }),
      });
      return res.json();
    },
    async walletBalance() {
      const uid = this.getUserId();
      if (!uid) return {};
      const res = await fetch(`${API_BASE}/wallet/balance/${encodeURIComponent(uid)}`, { cache: "no-store" });
      return res.ok ? res.json() : {};
    },

  };

  const $ = (sel, r = document) => r.querySelector(sel);

  function toast(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    setTimeout(() => t.classList.remove("show"), 2200);
  }
  function rarityClass(r) {
    const v = String(r || "common").toLowerCase();
    if (v === "legendary") return "legendary";
    if (v === "epic") return "epic";
    if (v === "rare") return "rare";
    return "common";
  }
  const getInt = (v, d = 1) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : d;
  };

  const PAGE_SIZE = 50;
  let ALL_CARDS = [];
  let CURRENT_PAGE = 1;

  function readPageFromURL() {
    const url = new URL(location.href);
    return getInt(url.searchParams.get("page"), 1);
  }
  function writePageToURL(page) {
    const url = new URL(location.href);
    if (page <= 1) url.searchParams.delete("page");
    else url.searchParams.set("page", String(page));
    history.replaceState(null, "", url.toString());
  }
  function totalPages() {
    return Math.max(1, Math.ceil(ALL_CARDS.length / PAGE_SIZE));
  }

  function packTile(p) {
    const code = (p.code || "BASE").toUpperCase();
    const img = `/assets/img/pack_${code.toLowerCase()}.png`;
    const granted = new Date(p.granted_at);
    const timeStr = isFinite(granted) ? granted.toLocaleString() : "";
    const disabled = (p.status || "").toLowerCase() !== "sealed";

    return `
      <div class="pack-tile" data-pack-id="${p.id}">
        <img src="${img}" alt="${code} pack" onerror="this.style.visibility='hidden'"/>
        <div class="grow">
          <div class="name">${p.name || code}</div>
          <div class="meta">Granted: ${timeStr || "—"} • Status: ${p.status}</div>
        </div>
        <button class="slate-primary" data-open="${p.id}" ${disabled ? "disabled" : ""}>Open</button>
      </div>
    `;
  }

  function cardTile(c) {
    const r = rarityClass(c.rarity);
    const team = c.team || "—";
    const name = c.name || "Unknown";
    const img = c.image_url || "/assets/img/card_placeholder.png";
    const rookie = c.is_rookie ? ` • Rookie` : "";
    return `
      <article class="card-tile" data-rarity="${r}">
        <img src="${img}" alt="${name} card" onerror="this.style.visibility='hidden'"/>
        <div class="meta">
          <h4>${name}</h4>
          <div class="sub">
            ${team} • <span class="badge ${r}">${r[0].toUpperCase() + r.slice(1)}</span>${rookie}
          </div>
        </div>
      </article>
    `;
  }

  async function renderPacks() {
    const uid = API.getUserId();
    const wrap = $("#packs");
    const counter = $("#packs-count");
    if (!uid || !wrap) return;

    wrap.setAttribute("aria-busy", "true");
    try {
      const all = await API.loadUserPacks(uid);
      const sealed = (all || []).filter((p) => (p.status || "").toLowerCase() === "sealed");
      counter.textContent = sealed.length
        ? `You have ${sealed.length} unopened pack${sealed.length === 1 ? "" : "s"}.`
        : `No unopened packs.`;

      if (!sealed.length) {
        wrap.innerHTML = `<div class="empty-state">Nothing to open right now.</div>`;
      } else {
        wrap.innerHTML = sealed.map(packTile).join("");
        wrap.querySelectorAll("button[data-open]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const packId = Number(btn.getAttribute("data-open"));
            if (!Number.isFinite(packId)) return;
            btn.disabled = true;
            try {
              const result = await API.openSealed(packId);
              if (result?.ok) {
                toast("🎉 Pack opened!");
                await renderPacks();
                await loadCards();
              } else {
                toast(result?.error || "Open failed");
              }
            } catch (e) {
              toast(e?.message || "Open failed");
            } finally {
              btn.disabled = false;
            }
          });
        });
      }
    } catch (e) {
      counter.textContent = "Failed to load packs.";
      wrap.innerHTML = `<div class="empty-state">Couldn't load your packs.</div>`;
    } finally {
      wrap.removeAttribute("aria-busy");
    }
  }

  function renderPager(whereId) {
    const where = document.getElementById(whereId);
    if (!where) return;

    const total = totalPages();
    if (ALL_CARDS.length <= PAGE_SIZE) {
      where.hidden = true;
      where.innerHTML = "";
      return;
    }

    where.hidden = false;
    where.innerHTML = `
      <button id="${whereId}-first" ${CURRENT_PAGE <= 1 ? "disabled" : ""} aria-label="First page">« First</button>
      <button id="${whereId}-prev"  ${CURRENT_PAGE <= 1 ? "disabled" : ""} aria-label="Previous page">‹ Prev</button>
      <span class="pill">Page ${CURRENT_PAGE} / ${total}</span>
      <label class="muted" style="display:flex; align-items:center; gap:6px;">
        Go to:
        <input type="number" id="${whereId}-goto" min="1" max="${total}" value="${CURRENT_PAGE}" />
      </label>
      <button id="${whereId}-next" ${CURRENT_PAGE >= total ? "disabled" : ""} aria-label="Next page">Next ›</button>
      <button id="${whereId}-last" ${CURRENT_PAGE >= total ? "disabled" : ""} aria-label="Last page">Last »</button>
    `;

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    bind(`${whereId}-first`, () => setPage(1));
    bind(`${whereId}-prev`, () => setPage(CURRENT_PAGE - 1));
    bind(`${whereId}-next`, () => setPage(CURRENT_PAGE + 1));
    bind(`${whereId}-last`, () => setPage(total));

    const goto = document.getElementById(`${whereId}-goto`);
    if (goto) {
      goto.addEventListener("change", () => {
        const p = getInt(goto.value, CURRENT_PAGE);
        setPage(Math.min(total, Math.max(1, p)));
      });
    }
  }

  function renderCardsPage() {
    const grid = $("#cards");
    const empty = $("#cards-empty");
    if (!grid) return;

    if (!ALL_CARDS.length) {
      grid.innerHTML = "";
      grid.removeAttribute("aria-busy");
      if (empty) empty.hidden = false;
      document.getElementById("cards-pager")?.setAttribute("hidden", "true");
      document.getElementById("cards-pager-top")?.setAttribute("hidden", "true");
      writePageToURL(1);
      return;
    }
    if (empty) empty.hidden = true;

    const total = totalPages();
    CURRENT_PAGE = Math.min(Math.max(1, CURRENT_PAGE), total);
    const start = (CURRENT_PAGE - 1) * PAGE_SIZE;
    const end = start + PAGE_SIZE;
    const slice = ALL_CARDS.slice(start, end);

    grid.innerHTML = slice.map(cardTile).join("");
    grid.removeAttribute("aria-busy");

    renderPager("cards-pager");
    renderPager("cards-pager-top");
    writePageToURL(CURRENT_PAGE);
  }

  function setPage(p) {
    CURRENT_PAGE = Math.max(1, Math.min(p, totalPages()));
    renderCardsPage();
  }

  async function loadCards() {
    const uid = API.getUserId();
    const grid = $("#cards");
    if (!uid || !grid) return;

    grid.setAttribute("aria-busy", "true");
    try {
      const cards = await API.loadUserCards(uid);
      ALL_CARDS = Array.isArray(cards) ? cards : [];
      renderCardsPage();
    } catch {
      grid.innerHTML = `<div class="empty-state">Couldn't load your cards.</div>`;
    } finally {
      grid.removeAttribute("aria-busy");
    }
  }

  async function loadBalance() {
    const el = $("#locker-balance");
    try {
      const d = await API.walletBalance();
      if (el) el.textContent = typeof d.balance === "number" ? `${d.balance} PC` : "—";
    } catch {
      if (el) el.textContent = "—";
    }
  }

  async function boot() {
    const uid = API.getUserId();
    if (!uid) {
      toast("Please log in to view your locker.");
      return;
    }
    CURRENT_PAGE = readPageFromURL();
    await Promise.all([loadBalance(), renderPacks(), loadCards()]);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
