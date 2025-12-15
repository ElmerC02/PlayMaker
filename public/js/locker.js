// /js/locker.js
(function () {
  // ======= CONFIG =======
  const { IS_LOCAL, API_BASE_DB, API_BASE_DATA, APP_API } = window.PlayMakerConfig;
  const API_BASE = APP_API; // unified backend base (".../api")

  // ======= API METHODS =======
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

  // ======= HELPERS =======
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
    return ["legendary", "epic", "rare"].includes(v) ? v : "common";
  }

  const getInt = (v, d = 1) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : d;
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const PAGE_SIZE = 50;
  let ALL_CARDS = [];
  let CURRENT_PAGE = 1;

  // ======= PAGINATION =======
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

  // ======= OVERLAY (PACK OPEN) =======
  const Overlay = {
    el: null,
    packArt: null,
    burst: null,
    row: null,
    btnClose: null,
    state: "idle",
    revealed: 0,
    rewards: [],

    init() {
      this.el = $("#pack-overlay");
      this.packArt = $("#pm-pack-art");
      this.burst = $("#pm-pack-burst");
      this.row = $("#pm-reveal-row");
      this.btnClose = $("#pm-close-overlay");

      if (this.btnClose) {
        this.btnClose.addEventListener("click", () => {
          if (this.state !== "done") return;
          this.hide();
        });
      }
    },

    show(packCode = "base") {
      if (!this.el) return;
      this.el.hidden = false;
      this.el.setAttribute("aria-hidden", "false");
      this.state = "opening";
      this.revealed = 0;
      this.rewards = [];
      if (this.btnClose) this.btnClose.disabled = true;

      // Choose pack image from code if you want (fallback base)
      const img = `/assets/img/pack_${String(packCode).toLowerCase()}.png`;
      if (this.packArt) this.packArt.src = img;
      if (this.row) this.row.innerHTML = "";
    },

    hide() {
      if (!this.el) return;
      this.el.hidden = true;
      this.el.setAttribute("aria-hidden", "true");
      this.state = "idle";
      if (this.row) this.row.innerHTML = "";
      if (this.packArt) this.packArt.classList.remove("opening");
      if (this.burst) this.burst.classList.remove("burst");
    },

    renderFacedown(rewards) {
      this.rewards = rewards;
      this.revealed = 0;

      this.row.innerHTML = rewards
        .map((c, i) => {
          const r = rarityClass(c.rarity);
          return `
            <div class="pm-reveal-card ${r}" data-i="${i}" role="button" tabindex="0" aria-label="Reveal card ${i + 1}">
              <div class="pm-reveal-inner">
                <div class="pm-face back">
                  <img
                    src="/assets/img/card_back_base.png"
                    alt="Card back"
                    class="pm-card-back-img"
                  />
                </div>
                <div class="pm-face front">
                  <img alt="" />
                </div>
              </div>
            </div>`;
        })
        .join("");

      // enable clicks
      this.row.querySelectorAll(".pm-reveal-card").forEach((cardEl) => {
        const onActivate = async () => {
          if (this.state !== "await_reveal") return;
          if (cardEl.classList.contains("revealed")) return;

          const idx = Number(cardEl.getAttribute("data-i"));
          const reward = this.rewards[idx];
          if (!reward) return;

          // set front image right before flipping (prevents flash)
          const frontImg = cardEl.querySelector(".pm-face.front img");
          if (frontImg) {
            frontImg.src = reward.image_url || reward.image || "/assets/img/card_placeholder.png";
            frontImg.alt = reward.name ? `${reward.name} card` : "Card";
          }

          cardEl.classList.add("revealed");
          cardEl.setAttribute("aria-disabled", "true");

          this.revealed += 1;

          if (this.revealed >= this.rewards.length) {
            this.state = "done";
            if (this.btnClose) this.btnClose.disabled = false;
          }
        };

        cardEl.addEventListener("click", onActivate);
        cardEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onActivate();
          }
        });
      });
    },

    async runSequence({ packCode = "base", rewards = [] }) {
      if (!this.el) return;

      // Pack shake + burst
      if (this.packArt) this.packArt.classList.add("opening");
      await sleep(520);
      if (this.burst) {
        this.burst.classList.remove("burst");
        void this.burst.offsetWidth; // restart animation
        this.burst.classList.add("burst");
      }
      await sleep(280);

      // Deal cards (stagger)
      this.state = "dealing";
      this.renderFacedown(rewards);
      const nodes = Array.from(this.row.querySelectorAll(".pm-reveal-card"));
      nodes.forEach((n) => (n.style.opacity = "0"));
      for (const n of nodes) {
        n.style.transition = "opacity 220ms ease, transform 220ms ease";
        n.style.transform = "translateY(10px) scale(.98)";
      }
      for (const n of nodes) {
        n.style.opacity = "1";
        n.style.transform = "translateY(0) scale(1)";
        await sleep(120);
      }

      this.state = "await_reveal";
    },
  };

  // ======= RENDER PACKS =======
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
      </div>`;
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
      </article>`;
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
              // show overlay immediately for snappy feel
              Overlay.show("base");

              const result = await API.openSealed(packId);

              if (result?.ok) {
                const rewards = Array.isArray(result.cards) ? result.cards : Array.isArray(result.rewards) ? result.rewards : [];
                if (!rewards.length) {
                  Overlay.hide();
                  toast("Opened, but no cards returned.");
                  await renderPacks();
                  await loadCards();
                  return;
                }

                await Overlay.runSequence({ packCode: "base", rewards });

                // do NOT refresh locker until user finishes reveal
                // when overlay closes, refresh packs + cards
                const onceClose = async () => {
                  // wait until user clicked Continue
                  while (Overlay.state !== "done") await sleep(80);
                  // (Continue button will hide it)
                  // refresh data
                  toast("🎉 Pack opened!");
                  await renderPacks();
                  await loadCards();
                };
                onceClose();
              } else {
                Overlay.hide();
                toast(result?.error || "Open failed");
              }
            } catch (e) {
              Overlay.hide();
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

  // ======= RENDER CARDS =======
  function renderPager(whereId) {
    const where = document.getElementById(whereId);
    if (!where) return;

    const total = totalPages();
    if (ALL_CARDS.length <= 50) {
      where.hidden = true;
      where.innerHTML = "";
      return;
    }

    where.hidden = false;
    where.innerHTML = `
      <button id="${whereId}-first" ${CURRENT_PAGE <= 1 ? "disabled" : ""}>« First</button>
      <button id="${whereId}-prev"  ${CURRENT_PAGE <= 1 ? "disabled" : ""}>‹ Prev</button>
      <span class="pill">Page ${CURRENT_PAGE} / ${total}</span>
      <label class="muted" style="display:flex; align-items:center; gap:6px;">
        Go to: <input type="number" id="${whereId}-goto" min="1" max="${total}" value="${CURRENT_PAGE}" />
      </label>
      <button id="${whereId}-next" ${CURRENT_PAGE >= total ? "disabled" : ""}>Next ›</button>
      <button id="${whereId}-last" ${CURRENT_PAGE >= total ? "disabled" : ""}>Last »</button>`;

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

  // ======= INIT =======
  async function boot() {
    Overlay.init();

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

// ===== Coin drop popup (every 12 hours) =====
async function checkCoinDropPopup() {
  const userId =
    (JSON.parse(localStorage.getItem("pm_user") || "null")?.id) ||
    (JSON.parse(localStorage.getItem("user") || "null")?.id) ||
    localStorage.getItem("user_id");

  if (!userId) return;

  const base = String(window.PlayMakerConfig?.APP_API || "https://api.eocyber.net/api").replace(/\/+$/, "");
  const statusUrl = `${base}/rewards/coins/status/${encodeURIComponent(userId)}`;

  const modal = document.getElementById("coin-drop-modal");
  const txt = document.getElementById("coin-drop-text");
  const sub = document.getElementById("coin-drop-sub");
  const claimBtn = document.getElementById("coin-drop-claim");
  const closeBtn = document.getElementById("coin-drop-close");

  if (!modal || !claimBtn || !closeBtn || !txt || !sub) return;

  try {
    const r = await fetch(statusUrl, { cache: "no-store" });
    const s = await r.json().catch(() => null);

    if (!r.ok || !s?.ok || !s.eligible) return;

    txt.textContent = "You have 200 coins available to claim.";
    sub.textContent = `Next drop: ${new Date(s.nextDropAt).toLocaleString()}`;

    modal.classList.remove("hidden"); // CSS handles display
    closeBtn.onclick = () => modal.classList.add("hidden");

    claimBtn.onclick = async () => {
      claimBtn.disabled = true;
      const oldText = claimBtn.textContent;
      claimBtn.textContent = "Claiming...";
      sub.textContent = "";

      try {
        const claimUrl = `${base}/rewards/coins/claim/${encodeURIComponent(userId)}`;
        const cr = await fetch(claimUrl, { method: "POST", cache: "no-store" });
        const out = await cr.json().catch(() => null);

        if (!cr.ok || !out?.ok) throw new Error(out?.error || `HTTP ${cr.status}`);

        if (out.claimed === 200) {
          const balEl = document.querySelector("#user-balance");
          if (balEl && out.newBalance != null) balEl.textContent = `${out.newBalance} PC`;
          modal.classList.add("hidden");
          return;
        }

        sub.textContent =
          out.reason === "already_claimed" ? "Already claimed for this drop." : "Nothing to claim right now.";
      } catch (e) {
        sub.textContent = `Claim failed: ${e.message}`;
      } finally {
        claimBtn.disabled = false;
        claimBtn.textContent = oldText;
      }
    };
  } catch {
    // ignore
  }
}

document.addEventListener("DOMContentLoaded", () => {
  // only run on locker page
  if (document.getElementById("coin-drop-modal")) checkCoinDropPopup();
});
