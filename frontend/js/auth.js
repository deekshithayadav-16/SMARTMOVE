
(function () {
  "use strict";

  const EYE_OPEN_SVG = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path>
      <circle cx="12" cy="12" r="3"></circle>
    </svg>`;

  const EYE_OFF_SVG = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"></path>
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7"></path>
      <path d="M2 12s3.5 7 10 7"></path>
      <line x1="2" x2="22" y1="2" y2="22"></line>
    </svg>`;

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  }

  function setFieldError(inputEl, errorEl, message) {
    if (!inputEl || !errorEl) return;

    errorEl.textContent = message;

    if (message) {
      inputEl.classList.add("is-invalid");
      inputEl.setAttribute("aria-invalid", "true");
    } else {
      inputEl.classList.remove("is-invalid");
      inputEl.removeAttribute("aria-invalid");
    }
  }

  function showBanner(bannerEl, type, message) {
    if (!bannerEl) return;

    bannerEl.className =
      `auth-status-banner ${
        type === "success" ? "auth-status-success" : "auth-status-error"
      }`;

    bannerEl.textContent = message;
    bannerEl.hidden = false;
  }

  function wirePasswordToggles() {
    document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
      btn.innerHTML = EYE_OPEN_SVG;
      btn.setAttribute("aria-pressed", "false");

      btn.addEventListener("click", () => {
        const input = document.getElementById(
          btn.getAttribute("data-toggle-password")
        );

        if (!input) return;

        const showing = input.type === "text";
        input.type = showing ? "password" : "text";

        btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_OFF_SVG;
        btn.setAttribute("aria-pressed", showing ? "false" : "true");
      });
    });
  }

  // LOGIN
  function initLoginPage() {
    const form = document.getElementById("loginForm");
    console.log("Login form found:", form);
    if (!form) return;

    const emailInput = document.getElementById("loginEmail");
    const passwordInput = document.getElementById("loginPassword");
    const rememberInput = document.getElementById("rememberMe");
    const emailError = document.getElementById("loginEmailError");
    const passwordError = document.getElementById("loginPasswordError");
    const statusBanner = document.getElementById("authStatusBanner");
    const demoFillBtn = document.getElementById("demoFillBtn");

    const REMEMBER_KEY = "smartmove_remembered_email";

    try {
      const savedEmail = localStorage.getItem(REMEMBER_KEY);
      if (savedEmail) {
        emailInput.value = savedEmail;
        if (rememberInput) rememberInput.checked = true;
      }
    } catch (_) {}

    const params = new URLSearchParams(window.location.search);

    if (params.get("registered") === "1") {
      showBanner(
        statusBanner,
        "success",
        "Account created successfully! Please log in."
      );
    }

    // Disable old demo login button
    if (demoFillBtn) {
      demoFillBtn.addEventListener("click", () => {
        showBanner(
          statusBanner,
          "error",
          "Demo login is disabled. Please use your registered account."
        );
      });
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      console.log("Login submit handler triggered");

      const email = emailInput.value.trim();
      const password = passwordInput.value;

      if (!email || !isValidEmail(email)) {
        setFieldError(
          emailInput,
          emailError,
          "Please enter a valid email address."
        );
        return;
      }

      setFieldError(emailInput, emailError, "");

      if (!password) {
        setFieldError(
          passwordInput,
          passwordError,
          "Please enter your password."
        );
        return;
      }

      setFieldError(passwordInput, passwordError, "");

      try {
        showBanner(statusBanner, "success", "Checking your account...");

        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password })
        });

        const result = await response.json();

        if (!response.ok) {
          showBanner(
            statusBanner,
            "error",
            result.error || "Login failed. Please try again."
          );
          return;
        }

        if (rememberInput && rememberInput.checked) {
          localStorage.setItem(REMEMBER_KEY, email);
        } else {
          localStorage.removeItem(REMEMBER_KEY);
        }

        // Flask session cookie is the actual login session.
        window.location.href = "/dashboard.html";

      } catch (error) {
        showBanner(
          statusBanner,
          "error",
          "Cannot connect to the server. Please try again."
        );
      }
    });
  }

  // REGISTRATION
  function initRegisterPage() {
    const form = document.getElementById("registerForm");
    if (!form) return;

    const nameInput = document.getElementById("regName");
    const emailInput = document.getElementById("regEmail");
    const passwordInput = document.getElementById("regPassword");
    const confirmInput = document.getElementById("regConfirmPassword");

    const nameError = document.getElementById("regNameError");
    const emailError = document.getElementById("regEmailError");
    const passwordError = document.getElementById("regPasswordError");
    const confirmError = document.getElementById("regConfirmPasswordError");
    const statusBanner = document.getElementById("authStatusBanner");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const name = nameInput.value.trim();
      const email = emailInput.value.trim();
      const password = passwordInput.value;
      const confirm = confirmInput.value;

      let valid = true;

      if (name.length < 2) {
        setFieldError(nameInput, nameError, "Enter your full name.");
        valid = false;
      } else {
        setFieldError(nameInput, nameError, "");
      }

      if (!isValidEmail(email)) {
        setFieldError(emailInput, emailError, "Enter a valid email.");
        valid = false;
      } else {
        setFieldError(emailInput, emailError, "");
      }

      if (password.length < 8) {
        setFieldError(
          passwordInput,
          passwordError,
          "Password must contain at least 8 characters."
        );
        valid = false;
      } else {
        setFieldError(passwordInput, passwordError, "");
      }

      if (confirm !== password || !confirm) {
        setFieldError(
          confirmInput,
          confirmError,
          "Passwords do not match."
        );
        valid = false;
      } else {
        setFieldError(confirmInput, confirmError, "");
      }

      if (!valid) {
        showBanner(
          statusBanner,
          "error",
          "Please correct the highlighted fields."
        );
        return;
      }

      try {
        showBanner(statusBanner, "success", "Creating your account...");

        const response = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, email, password })
        });

        const result = await response.json();

        if (!response.ok) {
          showBanner(
            statusBanner,
            "error",
            result.error || "Registration failed."
          );
          return;
        }

        window.location.href = "/login.html?registered=1";

      } catch (error) {
        showBanner(
          statusBanner,
          "error",
          "Cannot connect to the server. Please try again."
        );
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    wirePasswordToggles();
    initLoginPage();
    initRegisterPage();
  });

})();
