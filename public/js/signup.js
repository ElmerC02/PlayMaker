// signup.js — real API-ready signup form with local/production switching
document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("signup-form");
  const statusBox = document.getElementById("form-status");
  const el = (id) => document.getElementById(id);

  const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const API_BASE = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

  function setError(input, msg, errId) {
    const err = el(errId);
    if (err) {
      err.textContent = msg;
      err.hidden = !msg;
    }
    input.classList.toggle("invalid", !!msg);
    input.classList.toggle("valid", !msg && input.value);
    input.setAttribute("aria-invalid", !!msg);
    if (errId) input.setAttribute("aria-describedby", errId);
  }
  function clearError(input, errId) {
    setError(input, "", errId);
  }

  function validateUsername() {
    const username = el("username");
    if (!username.value.trim()) {
      setError(username, "Username is required.", "username-error");
      return false;
    }
    if (username.value.trim().length < 3) {
      setError(username, "Username must be at least 3 characters.", "username-error");
      return false;
    }
    clearError(username, "username-error");
    return true;
  }

  function validateEmail() {
    const email = el("email");
    const value = email.value.trim();
    const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!value) {
      setError(email, "Email is required.", "email-error");
      return false;
    }
    if (!pattern.test(value)) {
      setError(email, "Please enter a valid email address.", "email-error");
      return false;
    }
    clearError(email, "email-error");
    return true;
  }

  function validatePassword() {
    const password = el("password");
    const value = password.value;
    if (!value) {
      setError(password, "Password is required.", "password-error");
      return false;
    }
    if (value.length < 8 || !/\d/.test(value)) {
      setError(password, "Password must be at least 8 characters and include a number.", "password-error");
      return false;
    }
    clearError(password, "password-error");
    return true;
  }

  function validateConfirm() {
    const password = el("password").value;
    const confirm = el("confirm");
    if (!confirm.value) {
      setError(confirm, "Please confirm your password.", "confirm-error");
      return false;
    }
    if (confirm.value !== password) {
      setError(confirm, "Passwords do not match.", "confirm-error");
      return false;
    }
    clearError(confirm, "confirm-error");
    return true;
  }

  ["username", "email", "password", "confirm"].forEach((id) => {
    const input = el(id);
    input.addEventListener("input", () => {
      switch (id) {
        case "username": validateUsername(); break;
        case "email": validateEmail(); break;
        case "password": validatePassword(); break;
        case "confirm": validateConfirm(); break;
      }
    });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    statusBox.textContent = "";
    statusBox.className = "";

    const okUser = validateUsername();
    const okEmail = validateEmail();
    const okPass = validatePassword();
    const okConfirm = validateConfirm();

    if (!(okUser && okEmail && okPass && okConfirm)) {
      statusBox.textContent = "Please correct the errors below.";
      statusBox.className = "error";
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: el("username").value.trim(),
          email: el("email").value.trim(),
          password: el("password").value,
        }),
      });
      const user = await res.json();
      if (!res.ok) throw new Error(user.error || "Signup failed");

      localStorage.setItem("pm_user", JSON.stringify(user));
      statusBox.textContent = "Account created successfully!";
      statusBox.className = "success";
      setTimeout(() => (window.location.href = "index.html"), 1000);
    } catch (err) {
      statusBox.textContent = err.message || "Error creating account.";
      statusBox.className = "error";
    }
  });

  form.addEventListener("reset", () => {
    statusBox.textContent = "";
    statusBox.className = "";
    ["username", "email", "password", "confirm"].forEach((id) => {
      const input = el(id);
      clearError(input, `${id}-error`);
      input.classList.remove("valid", "invalid");
      input.removeAttribute("aria-invalid");
    });
  });
});
