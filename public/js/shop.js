// /js/shop.js
(() => {
  const API_BASE = (window.API_BASE_DB || "https://api.eocyber.net");

  function getUserId() {
    try {
      const u = JSON.parse(localStorage.getItem("pm_user") || "null");
      if (u && u.id) return u.id;
    } catch {}
    return localStorage.getItem("user_id") || null;
  }

  async function loadPacks() {
    const res = await fetch(`${API_BASE}/api/packs/types`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json(); // [{ id, code, name, price_coins, size, ... }]
  }

  async function buyPack(pack_type_id) {
    const user_id = getUserId();
    if (!user_id) throw new Error("not_logged_in");
    const res = await fetch(`${API_BASE}/api/shop/purchase`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id, pack_type_id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "purchase_failed");
    return data; // { ok, user_pack, purchase:{ new_balance, ... } }
  }

  async function openSealed(user_pack_id) {
    const user_id = getUserId();
    if (!user_id) throw new Error("not_logged_in");
    const res = await fetch(`${API_BASE}/api/packs/open-sealed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id, user_pack_id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "open_failed");
    return data; // { ok, rewards:[...] }
  }

  // Expose to the page without ES modules
  window.Shop = { API_BASE, getUserId, loadPacks, buyPack, openSealed };
})();
