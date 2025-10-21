// /js/shop.js
(function () {
  const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const API_BASE = IS_LOCAL ? "http://localhost:5000" : "https://api.eocyber.net";

  function getUserId() {
    try {
      const u = JSON.parse(localStorage.getItem("pm_user") || "null");
      if (u && u.id) return u.id;
    } catch {}
    const legacy = localStorage.getItem("user_id");
    if (legacy) return legacy;
    try {
      const u2 = JSON.parse(localStorage.getItem("user") || "null");
      if (u2 && u2.id) return u2.id;
    } catch {}
    return null;
  }

  async function loadPacks() {
    const res = await fetch(`${API_BASE}/api/packs/types`, { cache: "no-store" });
    if (!res.ok) throw new Error("packs_types_failed");
    return res.json();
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
    return data;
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
    return data;
  }

  async function loadUserPacks(user_id) {
    const uid = user_id || getUserId();
    if (!uid) throw new Error("not_logged_in");
    const res = await fetch(`${API_BASE}/api/user/packs/${uid}`, { cache: "no-store" });
    if (!res.ok) throw new Error("user_packs_failed");
    return res.json();
  }

  async function loadUserCards(user_id) {
    const uid = user_id || getUserId();
    if (!uid) throw new Error("not_logged_in");
    const res = await fetch(`${API_BASE}/api/user/cards/${uid}`, { cache: "no-store" });
    if (!res.ok) throw new Error("user_cards_failed");
    return res.json();
  }

  async function walletBalance(user_id) {
    const uid = user_id || getUserId();
    if (!uid) throw new Error("not_logged_in");
    const res = await fetch(`${API_BASE}/api/wallet/balance/${uid}`, { cache: "no-store" });
    if (!res.ok) throw new Error("wallet_balance_failed");
    return res.json();
  }

  window.Shop = {
    API_BASE,
    getUserId,
    loadPacks,
    buyPack,
    openSealed,
    loadUserPacks,
    loadUserCards,
    walletBalance,
  };
})();
