// locker.js
const user = JSON.parse(localStorage.getItem("user") || "null");
const uid = user?.id;

async function loadCollection() {
  const [cardsRes, packsRes] = await Promise.all([
    fetch(`https://api.eocyber.net/api/user/cards/${uid}`),
    fetch(`https://api.eocyber.net/api/user/packs/${uid}`),
  ]);
  const cards = await cardsRes.json();
  const packs = await packsRes.json();
  // render both lists (filter packs with status==='sealed' to show an Open button)
}
