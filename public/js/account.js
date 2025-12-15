// /public/js/account.js

function getCurrentUser() {
  try {
    const pm = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (pm) return pm;
    const legacy = JSON.parse(localStorage.getItem("user") || "null");
    if (legacy) return legacy;
  } catch {}
  return null;
}

function fmtDate(d) {
  if (!d) return "—";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleDateString();
}

const acctUsername = document.getElementById("acct-username");
const acctRole = document.getElementById("acct-role");
const acctMemberSince = document.getElementById("acct-member-since");
const acctUserId = document.getElementById("acct-userid");

const usernameInput = document.getElementById("username");
const displayNameInput = document.getElementById("displayName");

const usernameError = document.getElementById("usernameError");
const profileStatus = document.getElementById("profileStatus");
const resetProfile = document.getElementById("resetProfile");

const logoutBtn = document.getElementById("logoutBtn");
const sessionStatus = document.getElementById("sessionStatus");

function setStatus(el, msg) {
  el.textContent = msg || "";
}

const user = getCurrentUser();

if (!user) {
  acctUsername.textContent = "Not logged in";
  acctRole.textContent = "—";
  acctMemberSince.textContent = "Member since: —";
  acctUserId.textContent = "User ID: —";
  usernameInput.value = "";
  displayNameInput.value = "";
} else {
  const username = user.username || user.name || user.email || "User";
  const displayName = user.displayName || user.display_name || "";

  acctUsername.textContent = displayName ? `${displayName} (${username})` : username;
  acctRole.textContent = user.role || "User";
  acctMemberSince.textContent = `Member since: ${fmtDate(user.createdAt || user.created_at)}`;
  acctUserId.textContent = `User ID: ${user.id || localStorage.getItem("user_id") || "—"}`;

  usernameInput.value = username;
  displayNameInput.value = displayName;
}

// Save profile locally (until you wire backend endpoint)
document.getElementById("profileForm").addEventListener("submit", (e) => {
  e.preventDefault();
  usernameError.textContent = "";
  setStatus(profileStatus, "");

  const username = usernameInput.value.trim();
  const displayName = displayNameInput.value.trim();

  if (username.length < 3) {
    usernameError.textContent = "Username must be at least 3 characters.";
    usernameInput.classList.add("invalid");
    return;
  }
  usernameInput.classList.remove("invalid");

  const base = user || {};
  const updated = { ...base, username, displayName };
  localStorage.setItem("pm_user", JSON.stringify(updated));

  acctUsername.textContent = displayName ? `${displayName} (${username})` : username;
  setStatus(profileStatus, "Saved.");
});

resetProfile.addEventListener("click", () => {
  const u = getCurrentUser();
  const username = u?.username || u?.name || u?.email || "";
  const displayName = u?.displayName || u?.display_name || "";
  usernameInput.value = username;
  displayNameInput.value = displayName;
  setStatus(profileStatus, "Reset.");
});

// Page-only logout button (header logout is already handled by global.js too)
logoutBtn?.addEventListener("click", () => {
  try {
    localStorage.removeItem("pm_user");
    localStorage.removeItem("user");
    localStorage.removeItem("user_id");
  } catch {}
  setStatus(sessionStatus, "Logged out.");
  location.href = "/login.html";
});
