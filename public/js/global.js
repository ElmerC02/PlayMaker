async function loadBalance(userId) {
  try {
    const res = await fetch(`https://api.eocyber.net/api/wallet/balance/${userId}`);
    const data = await res.json();
    if (data.balance !== undefined) {
      document.querySelector("#user-balance").textContent = `${data.balance} 🪙`;
    }
  } catch (err) {
    console.error("Failed to load balance:", err);
  }
}

// Call it when the user logs in or when the page loads
const user = JSON.parse(localStorage.getItem("user"));
if (user?.id) {
  loadBalance(user.id);
}

async function injectHeader() {
  const mount = document.getElementById("header-mount");
  if (!mount) return;

  try {
    const res = await fetch("/partials/header.html", { cache: "no-store" });
    const html = await res.text();
    mount.innerHTML = html;

    // highlight active nav
    const path = location.pathname.replace(/\/+$/, "");
    document.querySelectorAll('nav a[data-nav]').forEach(a => {
      const href = a.getAttribute("href").replace(/\/+$/, "");
      if (href === path) a.setAttribute("aria-current", "page");
    });

    // wire profile dropdown
    const btn = document.getElementById("profile-btn");
    const dd  = document.getElementById("profile-dropdown");
    if (btn && dd) {
      btn.addEventListener("click", () => {
        dd.classList.toggle("hidden");
        btn.setAttribute("aria-expanded", dd.classList.contains("hidden") ? "false" : "true");
      });
      document.addEventListener("click", (e) => {
        if (!dd.classList.contains("hidden") && !dd.contains(e.target) && e.target !== btn) {
          dd.classList.add("hidden");
          btn.setAttribute("aria-expanded", "false");
        }
      });
    }

    // load balance if logged in (reuse your existing function)
    try {
      const u = JSON.parse(localStorage.getItem("pm_user") || "null");
      const id = u?.id || localStorage.getItem("user_id");
      if (id) {
        // assumes you implemented loadBalance(userId) earlier
        if (typeof loadBalance === "function") {
          loadBalance(id);
        } else {
          // minimal inline fallback
          const r = await fetch(`https://api.eocyber.net/api/wallet/balance/${id}`);
          const d = await r.json().catch(() => ({}));
          if (d && typeof d.balance === "number") {
            const el = document.querySelector("#user-balance");
            if (el) el.textContent = `${d.balance} 🪙`;
          }
        }
      }
    } catch (e) { /* ignore */ }

  } catch (e) {
    console.error("Failed to inject header:", e);
  }
}

document.addEventListener("DOMContentLoaded", injectHeader);
