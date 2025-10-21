document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("login-form");
  const statusBox = document.getElementById("form-status");
  const el = (id) => document.getElementById(id);

  function setError(input, msg, errId) {
    const err = el(errId);
    err.textContent = msg;
    err.hidden = !msg;
    input.classList.toggle("invalid", !!msg);
    input.classList.toggle("valid", !msg && input.value);
    input.setAttribute("aria-invalid", !!msg);
  }

  function clearError(input, errId) {
    setError(input, "", errId);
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
      setError(email, "Please enter a valid email.", "email-error");
      return false;
    }
    clearError(email, "email-error");
    return true;
  }

  function validatePassword() {
    const password = el("password");
    if (!password.value) {
      setError(password, "Password is required.", "password-error");
      return false;
    }
    clearError(password, "password-error");
    return true;
  }

  el("email").addEventListener("input", validateEmail);
  el("password").addEventListener("input", validatePassword);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    statusBox.textContent = "";
    statusBox.className = "";

    const okEmail = validateEmail();
    const okPass = validatePassword();
    if (!(okEmail && okPass)) {
      statusBox.textContent = "Please correct the errors below.";
      statusBox.className = "error";
      return;
    }

    // In production you would POST to API
    const IS_LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
    const API_BASE = IS_LOCAL ? "http://localhost:5000/api" : "https://api.eocyber.net/api";

    try {
      const res = await fetch(`${API_BASE}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: el("email").value.trim(),
          password: el("password").value,
        }),
      });

      if (!res.ok) throw new Error("Invalid credentials");
      const user = await res.json();
      localStorage.setItem("pm_user", JSON.stringify(user));
      statusBox.textContent = "Login successful!";
      statusBox.className = "success";

      setTimeout(() => (window.location.href = "index.html"), 1000);
    } catch {
      statusBox.textContent = "Invalid email or password.";
      statusBox.className = "error";
    }
  });

  form.addEventListener("reset", () => {
    statusBox.textContent = "";
    statusBox.className = "";
    ["email", "password"].forEach((id) => {
      const input = el(id);
      clearError(input, `${id}-error`);
      input.classList.remove("valid", "invalid");
      input.removeAttribute("aria-invalid");
    });
  });
});
