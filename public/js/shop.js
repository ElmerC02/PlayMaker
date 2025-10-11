// shop.js
const user = JSON.parse(localStorage.getItem("user") || "null");
const uid = user?.id;

async function loadPacks() {
  const res = await fetch("https://api.eocyber.net/api/packs/types");
  const packs = await res.json();
  // render cards/buttons...
}

async function buyPack(pack_type_id) {
  const res = await fetch("https://api.eocyber.net/api/shop/purchase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: uid, pack_type_id })
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error || "purchase_failed");
  // data.user_pack.id is your sealed pack – offer "Open"
}

async function openSealed(user_pack_id) {
  const res = await fetch("https://api.eocyber.net/api/packs/open-sealed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: uid, user_pack_id })
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error || "open_failed");
  // data.rewards is array of cards — render a reveal UI
}
