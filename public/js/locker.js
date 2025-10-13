// /js/locker.js
(function () {
  const API = window.Shop;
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

  function packTile(p) {
    const code = (p.code || "BASE").toUpperCase();
    const img = `/assets/img/pack_${code.toLowerCase()}.png`;
    const granted = new Date(p.granted_at);
    const timeStr = isFinite(granted) ? granted.toLocaleString() : "";

    return `
      <div class="pack-tile" data-pack-id="${p.id}">
        <img src="${img}" alt="${code} pack" onerror="this.style.visibility='hidden'"/>
        <div class="grow">
          <div class="name">${p.name || code}</div>
          <div class="meta">Granted: ${timeStr}</div>
        </div>
        <button class="slate-primary" data-open="${p.id}">Open</button>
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

  async function loadBalance() {
    const el = $("#locker-balance");
    try {
      const d = await API.walletBalance();
      if (el) el.textContent = (typeof d.balance === "number") ? `${d.balance} PC` : "—";
    } catch {
      if (el) el.textContent = "—";
    }
  }

  async function renderPacks() {
    const uid = API.getUserId();
    const wrap = $("#packs");
    const counter = $("#packs-count");
    if (!uid || !wrap) return;

    wrap.setAttribute("aria-busy", "true");
    try {
      const all = await API.loadUserPacks(uid);
      const sealed = (all || []).filter(p => p.status === "sealed");
      counter.textContent = sealed.length
        ? `You have ${sealed.length} unopened pack${sealed.length === 1 ? "" : "s"}.`
        : `No unopened packs.`;

      if (!sealed.length) {
        wrap.innerHTML = `<div class="empty-state">Nothing to open right now.</div>`;
      } else {
        wrap.innerHTML = sealed.map(packTile).join("");
        // wire open buttons
        wrap.querySelectorAll("button[data-open]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const packId = Number(btn.getAttribute("data-open"));
            if (!Number.isFinite(packId)) return;
            btn.disabled = true;
            try {
              const result = await API.openSealed(packId);
              if (result?.ok) {
                toast("🎉 Pack opened!");
                // Refresh both lists
                await renderPacks();
                await renderCards();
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

  async function renderCards() {
    const uid = API.getUserId();
    const grid = $("#cards");
    const empty = $("#cards-empty");
    if (!uid || !grid) return;

    grid.setAttribute("aria-busy", "true");
    try {
      const cards = await API.loadUserCards(uid);
      if (!cards.length) {
        grid.innerHTML = "";
        empty.hidden = false;
      } else {
        empty.hidden = true;
        grid.innerHTML = cards.map(cardTile).join("");
      }
    } catch {
      grid.innerHTML = `<div class="empty-state">Couldn't load your cards.</div>`;
    } finally {
      grid.removeAttribute("aria-busy");
    }
  }

  async function boot() {
    const uid = API.getUserId();
    if (!uid) {
      toast("Please log in to view your locker.");
      return;
    }
    await loadBalance();
    await renderPacks();
    await renderCards();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();