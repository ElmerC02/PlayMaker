// global.js — inject shared header + handle nav highlight, dropdown, balance, logout

async function loadBalance(userId) {
  const { APP_API } = window.PlayMakerConfig;
  try {
    const res = await fetch(`${APP_API}/wallet/balance/${encodeURIComponent(userId)}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && typeof data.balance !== "undefined") {
      const el = document.querySelector("#user-balance");
      if (el) el.textContent = `${data.balance} PC`;
    }
  } catch (err) {
    console.error("Failed to load balance:", err);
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
    const { IS_LOCAL, API_BASE_DATA } = window.PlayMakerConfig;
    const PROXY_BASE = API_BASE_DATA; // proxy for partials and static assets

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

document.addEventListener("DOMContentLoaded", injectHeader);
