// public/js/config.js
// ========================================
// Shared environment + API configuration
// Safe for use across all pages & scripts
// ========================================

window.PlayMakerConfig = (() => {
  const params = new URLSearchParams(location.search);
  const IS_LOCAL =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.protocol === "file:";

  const FORCE_LOCAL =
    params.get("env") === "local" ||
    localStorage.getItem("playmaker:env") === "local";

  const USE_LOCAL = IS_LOCAL || FORCE_LOCAL;

  const API_BASE_DB = USE_LOCAL
    ? "http://localhost:5000"
    : "https://api.eocyber.net";

  const API_BASE_DATA = USE_LOCAL
    ? "http://localhost:8080"
    : "https://proxy.eocyber.net";

  // Convenience combined endpoints
  const APP_API = `${API_BASE_DB}/api`;

  return {
    IS_LOCAL,
    USE_LOCAL,
    API_BASE_DB,
    API_BASE_DATA,
    APP_API,
  };
})();

// Optional legacy fallbacks for old scripts
window.API_BASE = window.PlayMakerConfig.API_BASE_DB;
window.API_BASE_DB = window.PlayMakerConfig.API_BASE_DB;
window.API_BASE_DATA = window.PlayMakerConfig.API_BASE_DATA;
