// public/js/config.js

// Detect environment dynamically
const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";

// DB API (users, picks, locker)
window.API_BASE_DB = IS_LOCAL
  ? "http://localhost:5000"
  : "https://api.eocyber.net";

// Sports data proxy (games, players, lines)
window.API_BASE_DATA = IS_LOCAL
  ? "http://localhost:8080"
  : "https://proxy.eocyber.net";

// Back-compat for older pages that read window.API_BASE
window.API_BASE = window.API_BASE_DB;
