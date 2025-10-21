// main.js — handle profile dropdown + logout
document.addEventListener("DOMContentLoaded", () => {
  const profileBtn = document.getElementById("profile-btn");
  const dropdown = document.getElementById("profile-dropdown");
  const logoutBtn = document.getElementById("logout-btn");

  if (!profileBtn || !dropdown) return;

  // Toggle dropdown
  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dropdown.classList.toggle("show");
  });

  // Close if clicking outside
  document.addEventListener("click", (e) => {
    if (!profileBtn.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.remove("show");
    }
  });

  // Logout clears user data and redirects
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      try {
        localStorage.removeItem("pm_user");
        localStorage.removeItem("user");
        localStorage.removeItem("user_id");
        localStorage.removeItem("playmaker:loggedIn");
      } catch {}
      window.location.href = "login.html";
    });
  }
});
