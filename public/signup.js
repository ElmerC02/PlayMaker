// signup.js
document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("signup-form");
  const statusBox = document.getElementById("form-status");

  const el = (id) => document.getElementById(id);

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

  // Live validation
  el("username").addEventListener("input", validateUsername);
  el("email").addEventListener("input", validateEmail);
  el("password").addEventListener("input", validatePassword);
  el("confirm").addEventListener("input", validateConfirm);

  // Handle submit
  form.addEventListener("submit", (e) => {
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
      const firstInvalid = document.querySelector(".invalid");
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    // ✅ Success: simulate account creation
    statusBox.textContent = "Account created successfully!";
    statusBox.className = "success";

    // Save login flag in localStorage
    localStorage.setItem("playmaker:loggedIn", "true");

    // Redirect to index.html after short delay
    setTimeout(() => {
      window.location.href = "index.html";
    }, 1000);
  });

  // Handle reset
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
