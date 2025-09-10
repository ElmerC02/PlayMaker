document.addEventListener("DOMContentLoaded", () => {
  const profileBtn = document.getElementById("profile-btn");
  const dropdown = document.getElementById("profile-dropdown");
  const logoutBtn = document.getElementById("logout-btn");

  if (!profileBtn || !dropdown) return;

  // Toggle dropdown on profile click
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

  // Logout clears localStorage
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      localStorage.removeItem("playmaker:loggedIn");
      window.location.href = "home.html";
    });
  }
});
