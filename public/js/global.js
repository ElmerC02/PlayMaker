// global.js — inject shared header + handle nav highlight, dropdown, balance, logout


async function fetchBalance(APP_API, userId) {
  const base = String(APP_API || "").replace(/\/+$/, "");
  const baseNoApi = base.replace(/\/api$/, "");

  const urls = Array.from(new Set([
    // If APP_API already includes "/api" (e.g., https://api.eocyber.net/api)
    `${base}/wallet/balance/${encodeURIComponent(userId)}`,
    // Try without the trailing /api in case APP_API is the bare host
    `${baseNoApi}/wallet/balance/${encodeURIComponent(userId)}`,
    // As a last resort, add /api if APP_API was already the bare host
    `${baseNoApi}/api/wallet/balance/${encodeURIComponent(userId)}`,
  ].filter(Boolean)));

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });

      if (res.ok) return await res.json();

      // 404 means “try the other path”
      if (res.status === 404) continue;

      // other errors should stop
      throw new Error(`HTTP ${res.status}`);
    } catch {
      // try next url
    }
  }

  throw new Error("No wallet balance endpoint found");
}

async function loadBalance(userId) {
  const { APP_API = "" } = window.PlayMakerConfig || {};
  if (!APP_API) return;

  try {
    const data = await fetchBalance(APP_API, userId);

    if (data && typeof data.balance !== "undefined") {
      const el = document.querySelector("#user-balance");
      if (el) el.textContent = `${data.balance} PC`;
    }
  } catch (err) {
    console.warn("Balance endpoint unavailable");
  }
}


function getCurrentUserId() {
  try {
    const pm = JSON.parse(localStorage.getItem("pm_user") || "null");
    if (pm?.id) return pm.id;
    const legacy = JSON.parse(localStorage.getItem("user") || "null");
    if (legacy?.id) return legacy.id;
  } catch {}
  const direct = localStorage.getItem("user_id");
  return direct || null;
}

function safePath(p) {
  return String(p || "").replace(/\/+$/, "");
}

async function injectHeader() {
  const mount = document.getElementById("header-mount");
  if (!mount) return;

  try {
    const { API_BASE_DATA = "" } = window.PlayMakerConfig || {};
    const PROXY_BASE = API_BASE_DATA || "";
    if (!PROXY_BASE) {
      console.error("PlayMakerConfig.API_BASE_DATA is missing; cannot load header partial.");
      return;
}


    // Load shared header (served from proxy in prod)
    const res = await fetch(`${PROXY_BASE}/partials/header.html`, { cache: "no-store" });
    const html = await res.text();
    mount.innerHTML = html;

    // Highlight active nav
    const path = safePath(location.pathname);
    document.querySelectorAll("nav a[data-nav]").forEach((a) => {
      const href = safePath(a.getAttribute("href"));
      if (href === path) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });

    // Dropdown toggle
    const btn = document.getElementById("profile-btn");
    const dd = document.getElementById("profile-dropdown");
    if (btn && dd) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        dd.classList.toggle("hidden");
        btn.setAttribute("aria-expanded", dd.classList.contains("hidden") ? "false" : "true");
      });

      document.addEventListener("click", (e) => {
        if (!dd.classList.contains("hidden") && !dd.contains(e.target) && e.target !== btn) {
          dd.classList.add("hidden");
          btn.setAttribute("aria-expanded", "false");
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !dd.classList.contains("hidden")) {
          dd.classList.add("hidden");
          btn.setAttribute("aria-expanded", "false");
          btn.focus();
        }
      });
    }

    // Logout handler
    const logout = document.getElementById("logout-btn");
    if (logout) {
      logout.addEventListener("click", () => {
        try {
          localStorage.removeItem("pm_user");
          localStorage.removeItem("user");
          localStorage.removeItem("user_id");
        } catch {}
        location.href = "/login.html";
      });
    }

    // Load balance if logged in
    const uid = getCurrentUserId();
    if (uid) loadBalance(uid);
    else {
      const el = document.querySelector("#user-balance");
      if (el) el.textContent = "0 PC";
    }
  } catch (e) {
    console.error("Failed to inject header:", e);
  }
}

// ===== AUTO PACK COUNTDOWN =====
function startPackCountdown() {
  const el = document.getElementById("pack-timer-value");
  if (!el) return;

  function getNextReset() {
    const now = new Date();
    const utcHours = now.getUTCHours();

    const next = new Date(now);
    if (utcHours < 12) {
      next.setUTCHours(12, 0, 0, 0);
    } else {
      next.setUTCDate(next.getUTCDate() + 1);
      next.setUTCHours(0, 0, 0, 0);
    }
    return next;
  }

  function updateTimer() {
    const now = new Date();
    const nextReset = getNextReset();
    const diff = nextReset - now;

    if (diff <= 0) {
      el.textContent = "Rewarding...";
      setTimeout(updateTimer, 60_000);
      return;
    }

    const totalMins = Math.floor(diff / 60000);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    el.textContent = `${hrs.toString().padStart(2, "0")}:${mins
      .toString()
      .padStart(2, "0")}`;
  }

  updateTimer();
  setInterval(updateTimer, 60_000); // update every minute
}

document.addEventListener("DOMContentLoaded", injectHeader);
