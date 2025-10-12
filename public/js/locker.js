// /js/locker.js
const API_BASE = (window.API_BASE_DB || "https://api.eocyber.net");
const $ = (sel, r = document) => r.querySelector(sel);

function getUserId() {
  try {
    const u = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (u && u.id) return u.id;
  } catch {}
  return localStorage.getItem("user_id") || null;
}

function toast(msg) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2000);
}

async function loadBalance() {
  const id = getUserId();
  const el = $("#locker-balance");
  if (!id || !el) return;
  try {
    const r = await fetch(`${API_BASE}/api/wallet/balance/${id}`, { cache: "no-store" });
    const d = await r.json();
    el.textContent = (typeof d.balance === "number") ? `${d.balance} PC` : "—";
  } catch {
    el.textContent = "—";
  }
}

/* ---------------- Packs ---------------- */

function packTile(p) {
  const canOpen = p.status === "sealed";
  const code = (p.pack_code || p.code || "PACK");
  const name = p.pack_name || p.name || "Mystery Pack";

  return `
    <div class="pack-tile" data-user-pack-id="${p.id}">
      <img src="assets/img/pack_${String(code).toLowerCase()}.png"
           alt="" onerror="this.style.visibility='hidden'"/>
      <div class="grow">
        <div class="name">${name}</div>
        <div class="meta">Code: ${code} • Status: ${p.status}</div>
      </div>
      <button class="slate-primary" ${canOpen ? "" : "disabled"} data-open="${p.id}">
        Open
      </button>
    </div>
  `;
}

function renderPacks(packs) {
  const wrap = $("#packs");
  const count = $("#packs-count");
  if (!wrap) return;

  const sealed = (packs || []).filter(p => p.status === "sealed");
  if (!sealed.length) {
    wrap.innerHTML = `<div class="empty-state">No unopened packs.</div>`;
    wrap.removeAttribute("aria-busy");
    if (count) count.innerHTML = `You have <strong>0</strong> unopened packs.`;
    return;
  }

  wrap.innerHTML = sealed.map(packTile).join("");
  wrap.removeAttribute("aria-busy");
  if (count) count.innerHTML = `You have <strong>${sealed.length}</strong> unopened pack${sealed.length>1?"s":""}.`;

  // wire Open buttons
  wrap.querySelectorAll("button[data-open]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const userPackId = btn.getAttribute("data-open");
      await openPack(userPackId, btn);
    });
  });
}

async function fetchPacks(userId) {
  // Prefer :id route; if not found, fall back to ?user_id=
  let r = await fetch(`${API_BASE}/api/user/packs/${userId}`, { cache: "no-store" });
  if (r.status === 404) {
    r = await fetch(`${API_BASE}/api/user/packs?user_id=${encodeURIComponent(userId)}`, { cache: "no-store" });
  }
  if (!r.ok) throw new Error("packs_failed");
  return r.json();
}

/* ---------------- Cards ---------------- */

function cardTile(c) {
  const img = c.image_url || "";
  const name = c.name || "Unknown Player";
  const team = c.team || "";
  const rarity = (c.rarity || "common");
  return `
    <article class="card-tile card-${rarity.toLowerCase()}">
      <img src="${img}" alt="${name} card"/>
      <div class="meta">
        <h4>${name}</h4>
        <div class="sub">${rarity.charAt(0).toUpperCase()+rarity.slice(1)}${team ? ` • ${team}` : ""}</div>
      </div>
    </article>
  `;
}

function renderCards(cards) {
  const wrap = $("#cards");
  const empty = $("#cards-empty");
  if (!wrap) return;

  if (!Array.isArray(cards) || !cards.length) {
    wrap.innerHTML = "";
    wrap.removeAttribute("aria-busy");
    if (empty) empty.hidden = false;
    return;
  }

  wrap.innerHTML = cards.map(cardTile).join("");
  wrap.removeAttribute("aria-busy");
  if (empty) empty.hidden = true;
}

async function fetchCards(userId) {
  // Prefer :id route; if not found, fall back to ?user_id=
  let r = await fetch(`${API_BASE}/api/user/cards/${userId}`, { cache: "no-store" });
  if (r.status === 404) {
    r = await fetch(`${API_BASE}/api/user/cards?user_id=${encodeURIComponent(userId)}`, { cache: "no-store" });
  }
  if (!r.ok) throw new Error("cards_failed");
  return r.json();
}

/* ---------------- Open pack ---------------- */

async function openPack(user_pack_id, buttonEl) {
  const user_id = getUserId();
  if (!user_id) { toast("Please log in first."); return; }

  if (buttonEl) buttonEl.disabled = true;
  try {
    const r = await fetch(`${API_BASE}/api/packs/open-sealed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id, user_pack_id })
    });
    const d = await r.json().catch(() => ({}));

    if (!r.ok || !d.ok) {
      toast(d.error || "Failed to open pack");
      return;
    }

    // Refresh both lists
    toast("🎉 Pack opened!");
    await Promise.all([refreshPacks(), refreshCards(), loadBalance()]);
  } catch (e) {
    toast("Network error opening pack");
  } finally {
    if (buttonEl) buttonEl.disabled = false;
  }
}

/* ---------------- Page lifecycle ---------------- */

async function refreshPacks() {
  const id = getUserId();
  if (!id) return;
  const packs = await fetchPacks(id);
  renderPacks(packs);
}

async function refreshCards() {
  const id = getUserId();
  if (!id) return;
  const cards = await fetchCards(id);
  renderCards(cards);
}

document.addEventListener("DOMContentLoaded", async () => {
  const id = getUserId();
  if (!id) {
    $("#packs-count")?.replaceChildren(document.createTextNode("Please log in to view your locker."));
    $("#packs")?.setAttribute("aria-busy", "false");
    $("#cards")?.setAttribute("aria-busy", "false");
    return;
  }
  await loadBalance();
  await Promise.all([refreshPacks(), refreshCards()]);
});
