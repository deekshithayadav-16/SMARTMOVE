/**
 * SMARTMOVE AI â€” Operations Dashboard Controller (dashboard.js)
 *
 * Manages dashboard initialization, data loading, navigation,
 * route search, autocomplete, route details, recommendations,
 * and dashboard visualizations.
 *
 * IMPORTANT:
 * - Uses SMARTMOVE_API as the centralized data access layer.
 * - Retrieves ML predictions and OR-Tools allocation results
 *   through the Flask backend API.
 * - Supports route-level summaries and missing-hour tracking.
 * - Fleet Planning Scenarios are illustrative simulations,
 *   separate from official OR-Tools allocation results.
 */

(function () {
  "use strict";

  const SESSION_KEY = "smartmove_demo_session";
 let currentUser = null;

async function requireLogin() {
  try {
    const response = await fetch("/api/auth/me", {
      method: "GET",
      credentials: "same-origin"
    });

    if (!response.ok) {
      window.location.replace("/login.html");
      return false;
    }

    const result = await response.json();

    currentUser = result.user || result;

    return true;

  } catch (error) {
    console.error("Authentication check failed:", error);

    window.location.replace("/login.html");

    return false;
  }
}

  const REMEMBER_KEY = "smartmove_remembered_email";
  const PREFS_KEY = "smartmove_prefs";
  const SIDEBAR_KEY = "smartmove_sidebar_collapsed";

  const DEFAULT_PREFS = {
    defaultPeakThreshold: 80,
    pageSize: 20,
    collapseSidebar: false,
  };

  const SECTION_META = {
    overview: {
      title: "Overview",
      subtitle: "Daily passenger outlook, buses recommended, and routes needing attention",
    },
    recommendations: {
      title: "Bus Allocation Recommendations",
      subtitle: "Review suggested buses, capacity coverage, and crowding status by route and hour",
    },
    forecast: {
      title: "Passenger Demand Forecast",
      subtitle: "Expected passengers by route and hour, with busy peak hours highlighted",
    },
    routes: {
      title: "Route Analysis",
      subtitle: "Search any route, inspect hourly demand vs. capacity, and compare corridors",
    },
    stops: {
      title: "Stop Analysis",
      subtitle: "See which stops draw higher demand (illustrative demo breakdown)",
    },
    simulation: {
      title: "Fleet Planning Scenarios",
      subtitle: "Illustrative browser simulation â€” adjust fleet size & bus capacity to compare impacts",
    },
    settings: {
      title: "Settings",
      subtitle: "Display preferences and local data source summary",
    },
  };

  const state = {
    data: null,
    summaries: [],
    activeSection: "overview",
    prefs: { ...DEFAULT_PREFS },
    controlsWired: false,
    // Forecast
    forecastRoute: "ALL",
    forecastWindow: "all",
    forecastPeakThreshold: 80,
    // Route Analysis
    selectedRoute: null, // canonical route ID (e.g. "219I") or null for all routes
    routeMetric: "totalDemandRaw",
    routeSort: "totalDemandRaw",
    comparedRoutes: [],
    // Stop Analysis
    stopRoute: "",
    stopWindow: "all",
    // Bus Allocation Recommendations
    recSearch: "",
    recRoute: "ALL",
    recStatus: "ALL",
    recSort: "default",
    recPage: 1,
    recFilteredRows: [],
    recSelectedKey: null, // `${route}|${hour}`
    // Fleet Planning Scenarios
    simFleet: 20,
    simCap: 50,
    simStrategy: "proportional",
    simRoute: "ALL",
    simPage: 1,
    simResult: null,
    simHasManualRun: false,
  };

  const api = window.SMARTMOVE_API;
  const charts = window.SMARTMOVE_CHARTS;

  function statusLabel(status) {
    if (status === "OVERCROWDED") {
      return { text: "â–² Over Capacity", cls: "status-over", short: "Over Capacity" };
    }
    if (status === "NEAR_CAPACITY") {
      return { text: "â— Near Capacity", cls: "status-near", short: "Near Capacity" };
    }
    if (status === "NORMAL") {
      return { text: "âœ“ Within Capacity", cls: "status-normal", short: "Within Capacity" };
    }
    return { text: "â€” Data Unavailable", cls: "status-muted", short: "Not Evaluated" };
  }

  function statusExplanation(status) {
    if (status === "OVERCROWDED") {
      return "Expected demand exceeds available space on the recommended buses. Consider adding buses or shortening headways.";
    }
    if (status === "NEAR_CAPACITY") {
      return "Expected demand uses 80%â€“100% of available space. Monitor closely and keep standby vehicles ready.";
    }
    if (status === "NORMAL") {
      return "Expected demand fits within recommended bus capacity with headroom below 80% utilization.";
    }
    return "This route-hour record is missing or could not be evaluated. Missing data is never treated as zero demand.";
  }

  function utilToneClass(ratio, hasZeroCapacityDemand) {
    if (hasZeroCapacityDemand) return "is-danger";
    if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "is-muted";
    if (ratio > 1.0) return "is-danger";
    if (ratio >= 0.8) return "is-warn";
    return "is-normal";
  }

  function setDatasetNotice(bannerId, textId, show, message) {
    const banner = document.getElementById(bannerId);
    const text = document.getElementById(textId);
    if (text && message) text.textContent = message;
    if (banner) banner.hidden = !show;
  }

  function formatUtilization(ratio) {
    if (ratio === null) return "No capacity";
    if (!Number.isFinite(ratio)) return "--";
    return `${Math.round(ratio * 100)}%`;
  }

  function formatPct(val, decimals) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "--";
    return `${Number(val).toFixed(decimals === undefined ? 1 : decimals)}%`;
  }

  function formatMissingHoursList(hours) {
    if (!Array.isArray(hours) || hours.length === 0) return "None";
    return hours.map((h) => api.formatHour(h)).join(", ");
  }

  const counterFrames = new WeakMap();

  function animateCounter(el, target, opts) {
    if (!el) return;
    if (target === null || target === undefined || !Number.isFinite(Number(target))) {
      el.textContent = "--";
      return;
    }
    const numTarget = Number(target);
    const decimals = opts?.decimals || 0;
    const suffix = opts?.suffix || "";
    const duration = opts?.duration || 520;

    if (counterFrames.has(el)) {
      cancelAnimationFrame(counterFrames.get(el));
    }

    const reduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      el.textContent = `${api.formatNumber(numTarget, decimals)}${suffix}`;
      return;
    }

    const startTime = performance.now();
    function tick(now) {
      const p = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = `${api.formatNumber(numTarget * eased, decimals)}${suffix}`;
      if (p < 1) {
        counterFrames.set(el, requestAnimationFrame(tick));
      } else {
        el.textContent = `${api.formatNumber(numTarget, decimals)}${suffix}`;
        counterFrames.delete(el);
      }
    }
    counterFrames.set(el, requestAnimationFrame(tick));
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function computeInitials(name) {
    const clean = String(name || "").trim();
    if (!clean) return "DM";
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function showSectionError(message) {
    const el = document.getElementById("globalSectionError");
    const txt = document.getElementById("globalSectionErrorText");
    if (txt) txt.textContent = ` ${message}`;
    if (el) el.hidden = false;
  }

  function clearSectionError() {
    const el = document.getElementById("globalSectionError");
    if (el) el.hidden = true;
  }

  function initHeaderMeta() {
    const dateEl = document.getElementById("topbarDate");
    if (dateEl) {
      try {
        dateEl.textContent = new Date().toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        });
      } catch (_) {
        dateEl.textContent = new Date().toDateString();
      }
    }

    const userEl = document.getElementById("topbarUser");
    const panelNameEl = document.getElementById("profilePanelName");
    const avatarEl = document.getElementById("profileAvatar");
    let displayName = "Depot Manager";

    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.name) {
          displayName = String(parsed.name).trim();
        }
      }
    } catch (_) {}

    if (userEl) userEl.textContent = displayName;
    if (panelNameEl) panelNameEl.textContent = `${displayName} Â· Planning Session`;
    if (avatarEl) avatarEl.textContent = computeInitials(displayName);
  }

  async function performSignOut() {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin"
    });

  } catch (error) {
    console.error("Logout failed:", error);

  } finally {
    currentUser = null;
    window.location.replace("/login.html");
  }
}

  function bindSignOut() {
    const signOutBtn = document.getElementById("signOutBtn");
    const profileSignOutBtn = document.getElementById("profileSignOutBtn");
    if (signOutBtn) signOutBtn.addEventListener("click", performSignOut);
    if (profileSignOutBtn) profileSignOutBtn.addEventListener("click", performSignOut);
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          state.prefs.defaultPeakThreshold = [75, 80, 85, 90].includes(Number(parsed.defaultPeakThreshold))
            ? Number(parsed.defaultPeakThreshold)
            : DEFAULT_PREFS.defaultPeakThreshold;
          state.prefs.pageSize = [15, 20, 35, 50].includes(Number(parsed.pageSize))
            ? Number(parsed.pageSize)
            : DEFAULT_PREFS.pageSize;
          state.prefs.collapseSidebar = Boolean(parsed.collapseSidebar);
        }
      }
      const collapsedFlag = localStorage.getItem(SIDEBAR_KEY);
      if (collapsedFlag === "true") state.prefs.collapseSidebar = true;
      if (collapsedFlag === "false") state.prefs.collapseSidebar = false;
    } catch (_) {}
    state.forecastPeakThreshold = state.prefs.defaultPeakThreshold;
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
      localStorage.setItem(SIDEBAR_KEY, String(state.prefs.collapseSidebar));
    } catch (_) {}
  }

  function applySidebarCollapsed(collapsed) {
    const shell = document.getElementById("appShell");
    const settingToggle = document.getElementById("settingCollapseSidebar");
    const collapseBtn = document.getElementById("sidebarCollapseBtn");

    state.prefs.collapseSidebar = Boolean(collapsed);
    if (shell) shell.classList.toggle("is-sidebar-collapsed", state.prefs.collapseSidebar);
    if (settingToggle) settingToggle.checked = state.prefs.collapseSidebar;
    if (collapseBtn) {
      collapseBtn.setAttribute(
        "aria-label",
        state.prefs.collapseSidebar ? "Expand sidebar" : "Collapse sidebar"
      );
    }
    savePrefs();
    setTimeout(() => charts.resizeAll(), 240);
  }

  let globalCloseDrawer = null;

  function wireSidebar() {
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebarBackdrop");
    const menuBtn = document.getElementById("menuBtn");
    const closeBtn = document.getElementById("sidebarCloseBtn");
    const collapseBtn = document.getElementById("sidebarCollapseBtn");

    applySidebarCollapsed(state.prefs.collapseSidebar);

    if (collapseBtn) {
      collapseBtn.addEventListener("click", () => {
        applySidebarCollapsed(!state.prefs.collapseSidebar);
      });
    }

    function openDrawer() {
      sidebar.classList.add("is-open");
      backdrop.classList.add("is-open");
      menuBtn.setAttribute("aria-expanded", "true");
    }

    function closeDrawer() {
      sidebar.classList.remove("is-open");
      backdrop.classList.remove("is-open");
      menuBtn.setAttribute("aria-expanded", "false");
    }

    if (menuBtn) menuBtn.addEventListener("click", openDrawer);
    if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
    if (backdrop) backdrop.addEventListener("click", closeDrawer);

    globalCloseDrawer = closeDrawer;
    return closeDrawer;
  }

  /* ------------------------------------------------------------------------
     SHARED AUTOCOMPLETE ENGINE (used by Jump to Route & Find Route)
     ------------------------------------------------------------------------ */
  function getMatchingRoutes(query) {
    if (!state.data) return [];
    const cleaned = String(query || "")
      .trim()
      .replace(/^route\s+/i, "")
      .replace(/^r(?=\d)/i, "")
      .toLowerCase();
    if (!cleaned) return [...state.summaries];
    const starts = state.summaries.filter((s) => s.route.toLowerCase().startsWith(cleaned));
    const contains = state.summaries.filter(
      (s) => !s.route.toLowerCase().startsWith(cleaned) && s.route.toLowerCase().includes(cleaned)
    );
    return [...starts, ...contains];
  }

  function attachRouteAutocomplete(config) {
    const input = document.getElementById(config.inputId);
    const listEl = document.getElementById(config.listId);
    const feedbackEl = document.getElementById(config.feedbackId);
    if (!input || !listEl) return;

    let activeIndex = -1;

    function hideList() {
      listEl.hidden = true;
      activeIndex = -1;
    }

    function showNotFound(raw) {
      hideList();
      if (feedbackEl) {
        feedbackEl.textContent = `Route not found for "${raw}". Valid routes: ${
          state.data ? state.data.routes.join(", ") : "1, 3, 5K, 10H, 20P, 25S, 26M, 219I, 272G"
        }.`;
        feedbackEl.hidden = false;
      }
    }

    function clearFeedback() {
      if (feedbackEl) feedbackEl.hidden = true;
    }

    function renderSuggestions() {
      if (!state.data) return;
      clearFeedback();
      const q = input.value;
      const matches = getMatchingRoutes(q);

      if (matches.length === 0) {
        listEl.innerHTML = `<div class="autocomplete-empty">Route not found for "${escapeHtml(q.trim())}".</div>`;
        listEl.hidden = false;
        activeIndex = -1;
        return;
      }

      listEl.innerHTML = matches
        .map(
          (item, idx) => `
            <button
              type="button"
              class="autocomplete-item ${idx === activeIndex ? "is-active" : ""}"
              role="option"
              data-ac-route="${escapeHtml(item.route)}"
            >
              <span><strong>Route ${escapeHtml(item.route)}</strong></span>
              <span class="autocomplete-item-meta">${api.formatNumber(item.totalDemandRaw, 0)} pax</span>
            </button>
          `
        )
        .join("");
      listEl.hidden = false;

      listEl.querySelectorAll("[data-ac-route]").forEach((btn) => {
        btn.addEventListener("mousedown", (e) => {
          // mousedown fires before input blur
          e.preventDefault();
          const rt = btn.getAttribute("data-ac-route");
          hideList();
          clearFeedback();
          config.onSelect(rt);
        });
      });
    }

    function commitQuery() {
      if (!state.data) return;
      const raw = input.value.trim();
      if (!raw) {
        hideList();
        clearFeedback();
        if (typeof config.onClear === "function") config.onClear();
        return;
      }

      const items = listEl.querySelectorAll("[data-ac-route]");
      if (activeIndex >= 0 && items[activeIndex]) {
        const chosen = items[activeIndex].getAttribute("data-ac-route");
        hideList();
        clearFeedback();
        config.onSelect(chosen);
        return;
      }

      const exact = api.findRoute(state.data, raw);
      if (exact) {
        hideList();
        clearFeedback();
        config.onSelect(exact);
        return;
      }

      const matches = getMatchingRoutes(raw);
      if (matches.length === 1) {
        hideList();
        clearFeedback();
        config.onSelect(matches[0].route);
        return;
      }

      if (matches.length > 1) {
        renderSuggestions();
        return;
      }

      showNotFound(raw);
    }

    input.addEventListener("focus", () => {
      if (state.data) renderSuggestions();
    });

    input.addEventListener("input", () => {
      activeIndex = -1;
      if (!input.value.trim() && typeof config.onInputEmpty === "function") {
        config.onInputEmpty();
      }
      renderSuggestions();
    });

    input.addEventListener("keydown", (e) => {
      const items = listEl.querySelectorAll("[data-ac-route]");
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (listEl.hidden) renderSuggestions();
        if (items.length > 0) {
          activeIndex = (activeIndex + 1) % items.length;
          items.forEach((el, i) => el.classList.toggle("is-active", i === activeIndex));
          items[activeIndex].scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length > 0) {
          activeIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
          items.forEach((el, i) => el.classList.toggle("is-active", i === activeIndex));
          items[activeIndex].scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        commitQuery();
      } else if (e.key === "Escape") {
        hideList();
        clearFeedback();
      }
    });

    input.addEventListener("search", () => {
      if (!input.value.trim()) {
        hideList();
        clearFeedback();
        if (typeof config.onClear === "function") config.onClear();
      } else {
        commitQuery();
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(`#${config.inputId}`) && !e.target.closest(`#${config.listId}`)) {
        hideList();
      }
    });
  }

  /**
   * Central navigation helper used by Jump to Route, Find Route,
   * Operational Insights, Attention cards, Schematic nodes, and row drawers.
   */
  function openRouteInAnalysis(routeId) {
    if (!state.data) return;
    const canonical = api.findRoute(state.data, routeId);
    if (!canonical) return;

    state.selectedRoute = canonical;

    const findInput = document.getElementById("routeSearchInput");
    if (findInput) findInput.value = canonical;
    const clearBtn = document.getElementById("routeClearBtn");
    if (clearBtn) clearBtn.hidden = false;
    const notFound = document.getElementById("routeNotFoundMsg");
    if (notFound) notFound.hidden = true;

    const globalInput = document.getElementById("globalRouteSearch");
    if (globalInput) globalInput.value = canonical;
    const globalFb = document.getElementById("globalSearchFeedback");
    if (globalFb) globalFb.hidden = true;

    // Ensure the selected route is visible on the multi-line comparison too
    if (!state.comparedRoutes.includes(canonical)) {
      if (state.comparedRoutes.length >= 4) state.comparedRoutes.shift();
      state.comparedRoutes.push(canonical);
    }

    switchSection("routes", globalCloseDrawer);
    const panel = document.getElementById("selectedRoutePanel");
    if (panel) {
      panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function clearSelectedRouteFilter() {
    state.selectedRoute = null;
    const findInput = document.getElementById("routeSearchInput");
    if (findInput) findInput.value = "";
    const clearBtn = document.getElementById("routeClearBtn");
    if (clearBtn) clearBtn.hidden = true;
    const notFound = document.getElementById("routeNotFoundMsg");
    if (notFound) notFound.hidden = true;
    const listEl = document.getElementById("routeSearchSuggestions");
    if (listEl) listEl.hidden = true;
    if (state.activeSection === "routes" && state.data) {
      renderRouteAnalysis();
    }
  }

  function wireHeaderPopovers(closeDrawer) {
    const notifBtn = document.getElementById("notifBtn");
    const notifPanel = document.getElementById("notifPanel");
    const profileBtn = document.getElementById("profileBtn");
    const profilePanel = document.getElementById("profilePanel");

    function closeAll() {
      if (notifPanel) notifPanel.hidden = true;
      if (notifBtn) notifBtn.setAttribute("aria-expanded", "false");
      if (profilePanel) profilePanel.hidden = true;
      if (profileBtn) profileBtn.setAttribute("aria-expanded", "false");
    }

    if (notifBtn && notifPanel) {
      notifBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = notifPanel.hidden;
        closeAll();
        notifPanel.hidden = !willOpen;
        notifBtn.setAttribute("aria-expanded", String(willOpen));
      });
    }

    if (profileBtn && profilePanel) {
      profileBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = profilePanel.hidden;
        closeAll();
        profilePanel.hidden = !willOpen;
        profileBtn.setAttribute("aria-expanded", String(willOpen));
      });
    }

    document.querySelectorAll("[data-quick-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-quick-nav");
        closeAll();
        switchSection(target, closeDrawer);
      });
    });

    document.addEventListener("click", (e) => {
      if (
        (notifPanel && !notifPanel.hidden && !e.target.closest("#notifPanel") && !e.target.closest("#notifBtn")) ||
        (profilePanel && !profilePanel.hidden && !e.target.closest("#profilePanel") && !e.target.closest("#profileBtn"))
      ) {
        closeAll();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAll();
        if (typeof closeDrawer === "function") closeDrawer();
      }
    });
  }

  function populateNotifications() {
    const container = document.getElementById("notifContent");
    if (!container || !state.data) return;

    const summary = api.getOverviewSummary(state.data);
    const hourlyAll = api.getHourlySeries(state.data, "ALL");
    const peakHour = hourlyAll.reduce(
      (best, cur) => ((cur.predictedRaw || 0) > (best.predictedRaw || 0) ? cur : best),
      { hour: 0, predictedRaw: 0 }
    );
    const topUnmetRoute = [...state.summaries].sort((a, b) => b.unmet - a.unmet)[0];
    const topDemandRoute = [...state.summaries].sort((a, b) => b.totalDemandRaw - a.totalDemandRaw)[0];

    const notices = [
      topDemandRoute
        ? {
            title: `Highest demand: Route ${escapeHtml(topDemandRoute.route)}`,
            body: `${api.formatNumber(topDemandRoute.totalDemandRaw, 0)} expected pax, peak at ${api.formatHour(topDemandRoute.peakHour)}.`,
            route: topDemandRoute.route,
          }
        : null,
      topUnmetRoute
        ? {
            title: `Priority review: Route ${escapeHtml(topUnmetRoute.route)}`,
            body: `${api.formatNumber(topUnmetRoute.unmet)} pax potentially not accommodated.`,
            route: topUnmetRoute.route,
          }
        : null,
      {
        title: `Peak network hour: ${api.formatHour(peakHour.hour)}`,
        body: `${api.formatNumber(peakHour.predictedRaw, 0)} expected passengers across recorded routes.`,
        route: null,
      },
      {
        title: `${summary.missingCombinationCount} missing route-hour records`,
        body: `${summary.totalRecords} of ${summary.expectedGridCount} route-hours present (missing hours are not treated as zero).`,
        route: null,
      },
    ].filter(Boolean);

    container.innerHTML = notices
      .map(
        (n) => `
          <div class="dropdown-note-item">
            <strong>${n.title}</strong>
            <span>${n.body}</span>
            ${
              n.route
                ? `<div style="margin-top:4px;"><button type="button" class="insight-link-btn" data-notif-route="${escapeHtml(n.route)}">View Route Details</button></div>`
                : ""
            }
          </div>
        `
      )
      .join("");

    container.querySelectorAll("[data-notif-route]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const panel = document.getElementById("notifPanel");
        if (panel) panel.hidden = true;
        openRouteInAnalysis(btn.getAttribute("data-notif-route"));
      });
    });
  }

  function switchSection(sectionId, closeDrawer) {
    if (!SECTION_META[sectionId]) return;
    state.activeSection = sectionId;
    clearSectionError();

    document.querySelectorAll(".nav-item[data-section]").forEach((btn) => {
      const active = btn.getAttribute("data-section") === sectionId;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-current", active ? "page" : "false");
    });

    document.querySelectorAll(".dashboard-section").forEach((sec) => {
      const match = sec.id === `section-${sectionId}`;
      sec.classList.toggle("is-active", match);
      sec.hidden = !match;
    });

    const meta = SECTION_META[sectionId];
    const titleEl = document.getElementById("topbarTitle");
    const subEl = document.getElementById("topbarSubtitle");
    if (titleEl) titleEl.textContent = meta.title;
    if (subEl) subEl.textContent = meta.subtitle;

    if (typeof closeDrawer === "function") closeDrawer();
    if (state.data) {
      renderActiveSection();
      requestAnimationFrame(() => charts.resizeAll());
    }
  }

  function renderActiveSection() {
    if (!state.data) return;
    try {
      clearSectionError();
      switch (state.activeSection) {
        case "overview":
          renderOverview();
          break;
        case "recommendations":
          renderRecommendations();
          break;
        case "forecast":
          renderForecast();
          break;
        case "routes":
          renderRouteAnalysis();
          break;
        case "stops":
          renderStopAnalysis();
          break;
        case "simulation":
          renderSimulation();
          break;
        case "settings":
          renderSettings();
          break;
      }
    } catch (err) {
      console.error("[SMARTMOVE Dashboard] Section render failed:", {
        section: state.activeSection,
        message: err?.message,
        stack: err?.stack,
        datasetStatus: state.data?.meta?.datasetStatus,
      });
      showSectionError(
        `Could not display the ${SECTION_META[state.activeSection]?.title || "selected"} view (${err?.message || "Unexpected rendering error"}). Other sections remain available.`
      );
    }
  }

  /* ------------------------------------------------------------------------
     SECTION 1: OVERVIEW
     ------------------------------------------------------------------------ */
  function renderOverview() {
    const summary = api.getOverviewSummary(state.data);
    const hourlyAll = api.getHourlySeries(state.data, "ALL");

    const dsStatus = state.data.meta?.datasetStatus || {};
    const hasPred = state.data.predictions.length > 0;
    const hasAlloc = state.data.allocations.length > 0;

    if (!hasPred || !hasAlloc) {
      const missingParts = [];
      if (!hasPred) missingParts.push("route_hour_predictions.csv");
      if (!hasAlloc) missingParts.push("allocation_results.csv");
      setDatasetNotice(
        "ovPartialDataNote",
        "ovPartialDataNoteText",
        true,
        `Partial data loaded: ${missingParts.join(" and ")} could not be loaded. Affected metrics are shown as "--" (not zero).`
      );
    } else {
      setDatasetNotice("ovPartialDataNote", "ovPartialDataNoteText", false);
    }

    document.getElementById("overviewRecordCount").textContent = hasAlloc
      ? `${summary.totalRecords} of ${summary.expectedGridCount} route-hours present (${summary.missingCombinationCount} missing)`
      : `Allocation dataset unavailable (${dsStatus.allocations?.count || 0} rows)`;
    animateCounter(document.getElementById("ovTotalRoutes"), summary.totalRoutes);
    document.getElementById("ovRoutesMeta").textContent =
      `Routes ${state.data.routes.join(", ")}`;

    animateCounter(
      document.getElementById("ovTotalDemand"),
      hasAlloc ? summary.totalPredictedAlloc : summary.totalPredictedRaw
    );
    document.getElementById("ovDemandMeta").textContent = hasAlloc
      ? `Recorded hours only (${summary.missingCombinationCount} missing)`
      : hasPred
      ? "From forecast CSV (allocation unavailable)"
      : "Forecast data unavailable";

    animateCounter(document.getElementById("ovTotalBuses"), summary.totalAllocatedBuses);
    document.getElementById("ovBusesMeta").textContent =
      summary.maxHourlyFleet !== null
        ? `Peak simultaneous fleet: ${summary.maxHourlyFleet} buses/hr`
        : "Allocation data unavailable";

    animateCounter(document.getElementById("ovServiceRate"), summary.servicePercentage, {
      decimals: 1,
      suffix: "%",
    });
    document.getElementById("ovServiceMeta").textContent = hasAlloc
      ? `${api.formatNumber(summary.totalServed)} served Â· ${api.formatNumber(summary.totalUnmet)} not accommodated`
      : "Allocation data unavailable";

    // Routes & Hours Requiring Attention
    const attentionRows = [...state.data.allocations]
      .filter((r) => r.overcrowdingStatus === "OVERCROWDED" && r.unmetPassengers > 0)
      .sort((a, b) => b.unmetPassengers - a.unmetPassengers)
      .slice(0, 3);

    const attentionGrid = document.getElementById("ovAttentionGrid");
    if (!hasAlloc) {
      attentionGrid.innerHTML =
        `<div class="empty-state is-unavailable" style="grid-column:1/-1;">Bus allocation records are unavailable â€” crowding alerts cannot be evaluated yet.</div>`;
    } else if (attentionRows.length === 0) {
      attentionGrid.innerHTML =
        `<div class="empty-state" style="grid-column:1/-1;">No route-hours exceed recommended bus capacity.</div>`;
    } else {
      attentionGrid.innerHTML = attentionRows
        .map(
          (r) => `
            <button type="button" class="attention-card" data-inspect-route="${escapeHtml(r.route)}">
              <div class="attention-card-top">
                <span class="attention-route">Route ${escapeHtml(r.route)} Â· ${api.formatHour(r.hour)}</span>
                <span class="attention-flag">Review Needed</span>
              </div>
              <span class="attention-detail">
                <strong>${api.formatNumber(r.predictedPassengers)}</strong> expected passengers with
                <strong>${r.allocatedBuses}</strong> recommended bus${r.allocatedBuses === 1 ? "" : "es"}.
                <strong>${api.formatNumber(r.unmetPassengers)}</strong> potentially not accommodated.
              </span>
              <span class="attention-action">View Route Details â†’</span>
            </button>
          `
        )
        .join("");

      attentionGrid.querySelectorAll("[data-inspect-route]").forEach((card) => {
        card.addEventListener("click", () => {
          openRouteInAnalysis(card.getAttribute("data-inspect-route"));
        });
      });
    }

    // Busiest Hour Indicator
    const peakHour = hourlyAll.reduce(
      (best, cur) => ((cur.predictedRaw || 0) > (best.predictedRaw || 0) ? cur : best),
      { hour: 0, predictedRaw: 0 }
    );
    document.getElementById("ovPeakHour").textContent = api.formatHour(peakHour.hour);
    document.getElementById("ovPeakPax").textContent = `${api.formatNumber(peakHour.predictedRaw, 0)} pax`;

    // Operational Insights strictly from loaded CSV data with clickable View Route Details
    const topDemandRoute = [...state.summaries].sort((a, b) => b.totalDemandRaw - a.totalDemandRaw)[0];
    const topUnmetRoute = [...state.summaries].sort((a, b) => b.unmet - a.unmet)[0];
    const peakSlot = [...state.data.allocations].sort((a, b) => b.unmetPassengers - a.unmetPassengers)[0];
    const highestUtilRoute = [...state.summaries]
      .filter((s) => s.routeUtilizationRatio !== null)
      .sort((a, b) => b.routeUtilizationRatio - a.routeUtilizationRatio)[0];

    const insights = [
      topDemandRoute
        ? {
            title: `Highest expected demand: Route ${escapeHtml(topDemandRoute.route)}`,
            desc: `${api.formatNumber(topDemandRoute.totalDemandRaw, 0)} expected pax across ${topDemandRoute.activeHours} recorded hours (peak at ${api.formatHour(topDemandRoute.peakHour)}).`,
            metric: `${api.formatNumber(topDemandRoute.peakDemand, 0)} peak`,
            route: topDemandRoute.route,
          }
        : null,
      peakSlot
        ? {
            title: `Priority hour: ${api.formatHour(peakSlot.hour)} on Route ${escapeHtml(peakSlot.route)}`,
            desc: `${api.formatNumber(peakSlot.unmetPassengers)} passengers potentially not accommodated with ${peakSlot.allocatedBuses} recommended buses.`,
            metric: `${formatUtilization(peakSlot.loadRatio)} full`,
            route: peakSlot.route,
          }
        : null,
      highestUtilRoute
        ? {
            title: `Highest route utilization: Route ${escapeHtml(highestUtilRoute.route)}`,
            desc: `Total expected demand exceeds total recommended capacity (${formatPct(highestUtilRoute.servicePercentage)} served).`,
            metric: `${formatUtilization(highestUtilRoute.routeUtilizationRatio)} util`,
            route: highestUtilRoute.route,
          }
        : null,
      topUnmetRoute
        ? {
            title: `Largest capacity shortfall: Route ${escapeHtml(topUnmetRoute.route)}`,
            desc: `${topUnmetRoute.overcrowdedSlots} of ${topUnmetRoute.activeHours} recorded hours are over capacity. Consider additional service.`,
            metric: `${api.formatNumber(topUnmetRoute.unmet)} short`,
            route: topUnmetRoute.route,
          }
        : null,
    ].filter(Boolean);

    const insightsEl = document.getElementById("ovInsightsList");
    insightsEl.innerHTML = insights
      .map(
        (item) => `
          <div class="insight-item">
            <div class="insight-item-stack">
              <strong>${item.title}</strong>
              <span>${item.desc}</span>
            </div>
            <div class="insight-right">
              <span class="insight-metric">${item.metric}</span>
              <button type="button" class="insight-link-btn" data-insight-route="${escapeHtml(item.route)}">
                View Route Details
              </button>
            </div>
          </div>
        `
      )
      .join("");

    insightsEl.querySelectorAll("[data-insight-route]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openRouteInAnalysis(btn.getAttribute("data-insight-route"));
      });
    });

    const summaryList = document.getElementById("ovSummaryList");
    summaryList.innerHTML = `
      <div class="summary-row">
        <span class="summary-row-label">Over capacity (needs review)</span>
        <span class="summary-row-value status-over">${hasAlloc ? summary.statusCounts.OVERCROWDED : "--"}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Near capacity (80% â€“ 100%)</span>
        <span class="summary-row-value status-near">${hasAlloc ? summary.statusCounts.NEAR_CAPACITY : "--"}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Within capacity (under 80%)</span>
        <span class="summary-row-value status-normal">${hasAlloc ? summary.statusCounts.NORMAL : "--"}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Not evaluated / missing records</span>
        <span class="summary-row-value status-muted">${hasAlloc ? summary.statusCounts.UNKNOWN : summary.missingCombinationCount}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Overall capacity utilization</span>
        <span class="summary-row-value">${hasAlloc ? formatUtilization(summary.networkUtilizationRatio) : "--"}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Missing route-hour combinations</span>
        <span class="summary-row-value">${summary.missingCombinationCount} of ${summary.expectedGridCount}</span>
      </div>
      <div class="summary-row">
        <span class="summary-row-label">Scheduled buses recorded (depot ref.)</span>
        <span class="summary-row-value">${summary.totalScheduledRequired !== null ? api.formatNumber(summary.totalScheduledRequired) : "Not provided"}</span>
      </div>
    `;

    charts.renderOverviewHourlyChart("ovHourlyChart", hourlyAll);
    charts.renderOverviewRouteChart("ovRouteChart", state.summaries);
    charts.renderStatusDoughnutChart("ovStatusChart", summary.statusCounts);
  }

  /* ------------------------------------------------------------------------
     SECTION 2: BUS ALLOCATION RECOMMENDATIONS
     ------------------------------------------------------------------------ */
  function renderRecDetailDrawer(row) {
    const panel = document.getElementById("recRowDetailPanel");
    if (!panel) return;
    if (!row) {
      panel.hidden = true;
      return;
    }
    const st = statusLabel(row.overcrowdingStatus);
    document.getElementById("recDetailTitle").textContent =
      `Route ${row.route} â€” ${api.formatHour(row.hour)}`;
    document.getElementById("recDetailStatusNote").textContent =
      `${st.short}: ${statusExplanation(row.overcrowdingStatus)}`;

    const schedText =
      row.scheduledBusesRequired !== null ? String(row.scheduledBusesRequired) : "Not provided";
    const gapText =
      row.scheduledBusesRequired !== null
        ? `${row.scheduledBusesRequired - row.allocatedBuses} fewer recommended`
        : "No timetable comparison";

    document.getElementById("recDetailGrid").innerHTML = `
      <div class="mini-kpi">
        <span class="mini-kpi-label">Expected Passengers</span>
        <span class="mini-kpi-value">${api.formatNumber(row.predictedPassengers)}</span>
        <span class="mini-kpi-sub">Rounded allocation input</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Model Recommendation</span>
        <span class="mini-kpi-value" style="color:var(--cyan);">${row.allocatedBuses} buses</span>
        <span class="mini-kpi-sub">${api.formatNumber(row.allocatedCapacity)} total seats (${row.busCapacity}/bus)</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Scheduled Buses (Depot Ref.)</span>
        <span class="mini-kpi-value">${schedText}</span>
        <span class="mini-kpi-sub">${escapeHtml(gapText)}</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Capacity Utilization</span>
        <span class="mini-kpi-value ${st.cls}">${formatUtilization(row.loadRatio)}</span>
        <span class="mini-kpi-sub">${formatPct(row.servicePercentage)} accommodated</span>
      </div>
    `;

    const openBtn = document.getElementById("recDetailOpenRouteBtn");
    if (openBtn) {
      openBtn.onclick = () => openRouteInAnalysis(row.route);
    }

    panel.hidden = false;
  }

  function renderRecommendations() {
    const hasAlloc = state.data.allocations.length > 0;
    const allocErr = state.data.meta?.datasetStatus?.allocations?.error;
    if (!hasAlloc) {
      setDatasetNotice(
        "recUnavailableNote",
        "recUnavailableNoteText",
        true,
        `Bus allocation recommendations are unavailable: ${allocErr || "allocation_results.csv could not be loaded."}`
      );
      ["recOverCount", "recNearCount", "recNormCount", "recUnmetSum"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = "--";
      });
      const tbody = document.getElementById("recTableBody");
      if (tbody) {
        tbody.innerHTML =
          `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px;">Data unavailable â€” allocation_results.csv did not load.</td></tr>`;
      }
      renderRecDetailDrawer(null);
      charts.destroyChart("recStackedChart");
      const summaryEl = document.getElementById("recTableSummary");
      if (summaryEl) summaryEl.textContent = "Data unavailable";
      return;
    }
    setDatasetNotice("recUnavailableNote", "recUnavailableNoteText", false);

    const searchQ = state.recSearch.trim().toLowerCase();

    const filtered = state.data.allocations.filter((r) => {
      if (state.recRoute !== "ALL" && r.route !== state.recRoute) return false;
      if (state.recStatus !== "ALL" && r.overcrowdingStatus !== state.recStatus) return false;
      if (searchQ) {
        const hourStr = api.formatHour(r.hour).toLowerCase();
        const routeStr = `route ${r.route}`.toLowerCase();
        const rawRoute = r.route.toLowerCase();
        if (!rawRoute.includes(searchQ) && !routeStr.includes(searchQ) && !hourStr.includes(searchQ)) {
          return false;
        }
      }
      return true;
    });

    if (state.recSort === "unmetDesc") {
      filtered.sort((a, b) => (b.unmetPassengers || 0) - (a.unmetPassengers || 0));
    } else if (state.recSort === "loadDesc") {
      filtered.sort((a, b) => (b.loadRatio ?? -1) - (a.loadRatio ?? -1));
    } else if (state.recSort === "serviceAsc") {
      filtered.sort((a, b) => (a.servicePercentage ?? Infinity) - (b.servicePercentage ?? Infinity));
    } else if (state.recSort === "busesDesc") {
      filtered.sort((a, b) => (b.allocatedBuses || 0) - (a.allocatedBuses || 0));
    } else {
      filtered.sort((a, b) =>
        a.route === b.route
          ? a.hour - b.hour
          : a.route.localeCompare(b.route, undefined, { numeric: true })
      );
    }

    state.recFilteredRows = filtered;

    const over = filtered.filter((r) => r.overcrowdingStatus === "OVERCROWDED").length;
    const near = filtered.filter((r) => r.overcrowdingStatus === "NEAR_CAPACITY").length;
    const norm = filtered.filter((r) => r.overcrowdingStatus === "NORMAL").length;
    const unmetSum = filtered.reduce((s, r) => s + r.unmetPassengers, 0);

    animateCounter(document.getElementById("recOverCount"), over, { duration: 360 });
    animateCounter(document.getElementById("recNearCount"), near, { duration: 360 });
    animateCounter(document.getElementById("recNormCount"), norm, { duration: 360 });
    animateCounter(document.getElementById("recUnmetSum"), unmetSum, { duration: 400 });

    const noteEl = document.getElementById("recActionNote");
    if (noteEl) {
      noteEl.textContent =
        over > 0
          ? `${over} route-hour${over === 1 ? "" : "s"} over capacity. Click any row to compare vs. scheduled buses.`
          : "All shown route-hours fit within recommended bus capacity.";
    }

    const byHour = state.recRoute !== "ALL";
    document.getElementById("recChartTitle").textContent = byHour
      ? `Passengers Accommodated vs. Potentially Not Accommodated â€” Route ${state.recRoute}`
      : "Passengers Accommodated vs. Potentially Not Accommodated by Route";
    charts.renderServedVsUnmetChart("recStackedChart", filtered, byHour);

    const pageSize = state.prefs.pageSize || 20;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.recPage > totalPages) state.recPage = totalPages;
    const start = (state.recPage - 1) * pageSize;
    const pageRows = filtered.slice(start, start + pageSize);

    const tbody = document.getElementById("recTableBody");
    if (pageRows.length === 0) {
      tbody.innerHTML =
        `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px;">No route-hours match the active search or filter.</td></tr>`;
    } else {
      tbody.innerHTML = pageRows
        .map((r) => {
          const st = statusLabel(r.overcrowdingStatus);
          const rowKey = `${r.route}|${r.hour}`;
          const isSelected = state.recSelectedKey === rowKey;
          const hasZeroCapDemand = r.allocatedCapacity === 0 && r.predictedPassengers > 0;
          const barWidth = hasZeroCapDemand
            ? 100
            : r.loadRatio === null || !Number.isFinite(r.loadRatio)
            ? 0
            : Math.max(4, Math.min(100, Math.round(r.loadRatio * 100)));
          const barCls = utilToneClass(r.loadRatio, hasZeroCapDemand);
          return `
            <tr class="is-clickable-row ${isSelected ? "is-selected-row" : ""}" data-rec-key="${escapeHtml(rowKey)}">
              <td><strong>Route ${escapeHtml(r.route)}</strong></td>
              <td class="num">${api.formatHour(r.hour)}</td>
              <td class="num">${api.formatNumber(r.predictedPassengers)}</td>
              <td class="num"><strong>${r.allocatedBuses}</strong></td>
              <td class="num">${api.formatNumber(r.servedPassengers)}</td>
              <td class="num" style="color:${r.unmetPassengers > 0 ? "#fca5a5" : "#cbd5e1"};">${api.formatNumber(r.unmetPassengers)}</td>
              <td class="num">
                <div class="service-cell-wrap" title="${st.short}">
                  <div class="progress-track">
                    <div class="progress-fill ${barCls}" style="width:${barWidth}%;"></div>
                  </div>
                  <span style="min-width:54px;text-align:right;">${formatUtilization(r.loadRatio)}</span>
                </div>
              </td>
              <td><span class="status-text ${st.cls}" title="${escapeHtml(statusExplanation(r.overcrowdingStatus))}">${st.text}</span></td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("tr[data-rec-key]").forEach((tr) => {
        tr.addEventListener("click", () => {
          const key = tr.getAttribute("data-rec-key");
          state.recSelectedKey = state.recSelectedKey === key ? null : key;
          const found = state.data.allocations.find((a) => `${a.route}|${a.hour}` === state.recSelectedKey);
          renderRecDetailDrawer(found || null);
          tbody.querySelectorAll("tr[data-rec-key]").forEach((rowEl) => {
            rowEl.classList.toggle("is-selected-row", rowEl.getAttribute("data-rec-key") === state.recSelectedKey);
          });
        });
      });
    }

    const selectedObj = state.recSelectedKey
      ? filtered.find((a) => `${a.route}|${a.hour}` === state.recSelectedKey)
      : null;
    if (!selectedObj) {
      renderRecDetailDrawer(null);
    } else {
      renderRecDetailDrawer(selectedObj);
    }

    document.getElementById("recTableSummary").textContent =
      filtered.length === 0
        ? "0 records"
        : `Showing ${start + 1}â€“${Math.min(start + pageSize, filtered.length)} of ${
            filtered.length
          } route-hours`;
    document.getElementById("recPageIndicator").textContent = `Page ${state.recPage} / ${totalPages}`;
    document.getElementById("recPrevBtn").disabled = state.recPage <= 1;
    document.getElementById("recNextBtn").disabled = state.recPage >= totalPages;
  }

  /* ------------------------------------------------------------------------
     SECTION 3: PASSENGER DEMAND FORECAST
     ------------------------------------------------------------------------ */
  function hourMatchesWindow(hour, windowKey) {
    if (windowKey === "early") return hour >= 0 && hour <= 6;
    if (windowKey === "morning") return hour >= 6 && hour <= 11;
    if (windowKey === "midday") return hour >= 11 && hour <= 16;
    if (windowKey === "evening") return hour >= 16 && hour <= 21;
    if (windowKey === "late") return hour >= 21 && hour <= 23;
    return true;
  }

  function renderForecast() {
    const hasPred = state.data.predictions.length > 0;
    const predErr = state.data.meta?.datasetStatus?.predictions?.error;
    if (!hasPred) {
      setDatasetNotice(
        "forecastUnavailableNote",
        "forecastUnavailableNoteText",
        true,
        `Passenger demand forecast is unavailable: ${predErr || "route_hour_predictions.csv could not be loaded."}`
      );
      document.getElementById("forecastPeakCallout").textContent = "Forecast data unavailable";
      document.getElementById("forecastHighHour").textContent = "--";
      document.getElementById("forecastHighSub").textContent = "Data unavailable";
      document.getElementById("forecastLowHour").textContent = "--";
      document.getElementById("forecastLowSub").textContent = "Data unavailable";
      document.getElementById("forecastTableBody").innerHTML =
        `<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:20px;">Data unavailable â€” route_hour_predictions.csv did not load.</td></tr>`;
      document.getElementById("forecastDetailBody").innerHTML =
        `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:20px;">Data unavailable â€” route_hour_predictions.csv did not load.</td></tr>`;
      charts.destroyChart("forecastHourlyChart");
      return;
    }
    setDatasetNotice("forecastUnavailableNote", "forecastUnavailableNoteText", false);

    const isCombined = state.forecastRoute === "ALL";
    const fullSeries24 = api.getHourlySeries24(state.data, state.forecastRoute);
    const series = fullSeries24.filter((h) => hourMatchesWindow(h.hour, state.forecastWindow));
    const scopeLabel = isCombined
      ? `Combined â€” All ${state.data.routes.length} Routes`
      : `Individual Route â€” Route ${state.forecastRoute}`;

    document.getElementById("forecastChartTitle").textContent = isCombined
      ? "Passenger Demand Forecast â€” All Routes Combined"
      : `Passenger Demand Forecast â€” Route ${state.forecastRoute}`;

    const scopePill = document.getElementById("forecastScopeLabel");
    if (scopePill) {
      scopePill.textContent = scopeLabel;
      scopePill.classList.toggle("is-combined", isCombined);
    }

    const missingInView = series.filter((h) => !h.hasRecord).map((h) => h.hour);
    const missingNoteEl = document.getElementById("forecastMissingNote");
    if (missingNoteEl) {
      if (missingInView.length > 0) {
        missingNoteEl.innerHTML = `<strong>Missing data notice:</strong> No forecast record exists for ${missingInView.length} hour${
          missingInView.length === 1 ? "" : "s"
        } in this view (${formatMissingHoursList(missingInView)}). Missing hours are left blank and are <strong>not</strong> treated as zero passenger demand.`;
        missingNoteEl.hidden = false;
      } else {
        missingNoteEl.hidden = true;
      }
    }

    const activeHours = series.filter((h) => h.hasRecord && h.predictedRaw > 0);
    const peak = activeHours.reduce(
      (best, cur) => (cur.predictedRaw > best.predictedRaw ? cur : best),
      activeHours[0] || { hour: null, predictedRaw: null }
    );
    const lowest = activeHours.reduce(
      (best, cur) => (cur.predictedRaw < best.predictedRaw ? cur : best),
      activeHours[0] || { hour: null, predictedRaw: null }
    );

    const cutoff = (peak.predictedRaw || 0) * (state.forecastPeakThreshold / 100);
    const peakCount = activeHours.filter((h) => h.predictedRaw >= cutoff).length;

    document.getElementById("forecastPeakCallout").innerHTML =
      peak.hour !== null
        ? `Busiest hour: <strong class="mono">${api.formatHour(peak.hour)}</strong> (${api.formatNumber(
            peak.predictedRaw,
            0
          )} pax) Â· ${peakCount} peak hour${peakCount === 1 ? "" : "s"} highlighted`
        : "No active demand records in this time window.";

    document.getElementById("forecastHighHour").textContent =
      peak.hour !== null ? api.formatHour(peak.hour) : "--";
    document.getElementById("forecastHighSub").textContent =
      peak.predictedRaw !== null
        ? `${api.formatNumber(peak.predictedRaw, 0)} expected passengers`
        : "No active records";

    document.getElementById("forecastLowHour").textContent =
      lowest.hour !== null ? api.formatHour(lowest.hour) : "--";
    document.getElementById("forecastLowSub").textContent =
      lowest.predictedRaw !== null
        ? `${api.formatNumber(lowest.predictedRaw, 0)} expected passengers`
        : "No active records";

    charts.renderForecastChart("forecastHourlyChart", series, state.forecastPeakThreshold);

    const tbody = document.getElementById("forecastTableBody");
    tbody.innerHTML = state.summaries
      .map((item) => {
        const isSelected = state.forecastRoute === item.route;
        return `
          <tr class="${isSelected ? "is-peak-row" : ""}" data-pick-route="${escapeHtml(
            item.route
          )}" style="cursor:pointer;">
            <td><strong>Route ${escapeHtml(item.route)}</strong></td>
            <td class="num">${item.activeHours} / 24</td>
            <td class="num">${item.peakHour !== null ? api.formatHour(item.peakHour) : "--"}</td>
            <td class="num">${api.formatNumber(item.peakDemand, 0)}</td>
            <td class="num">${api.formatNumber(item.totalDemandRaw, 0)}</td>
            <td class="num">${api.formatNumber(item.avgHourlyDemand, 0)}</td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("tr[data-pick-route]").forEach((row) => {
      row.addEventListener("click", () => {
        const rt = row.getAttribute("data-pick-route");
        state.forecastRoute = rt;
        document.getElementById("forecastRouteSelect").value = rt;
        renderForecast();
      });
    });

    // Hourly route-by-hour breakdown table
    const detailRows = state.data.predictions
      .filter((p) => {
        if (!isCombined && p.route !== state.forecastRoute) return false;
        return hourMatchesWindow(p.hour, state.forecastWindow);
      })
      .sort((a, b) => b.predictedPassengers - a.predictedPassengers);

    const detailMax = Math.max(1, ...detailRows.map((p) => p.predictedPassengers));
    const detailCutoff = detailMax * (state.forecastPeakThreshold / 100);

    document.getElementById("forecastDetailTitle").textContent = isCombined
      ? "Route & Hour Breakdown â€” All Routes"
      : `Hourly Breakdown â€” Route ${state.forecastRoute}`;

    const detailBody = document.getElementById("forecastDetailBody");
    if (detailRows.length === 0) {
      detailBody.innerHTML =
        `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:20px;">No forecast records in this time window.</td></tr>`;
    } else {
      detailBody.innerHTML = detailRows
        .map((p) => {
          const isPeak = p.predictedPassengers >= detailCutoff && p.predictedPassengers > 0;
          return `
            <tr class="${isPeak ? "is-peak-row" : ""}">
              <td><strong>Route ${escapeHtml(p.route)}</strong></td>
              <td class="num">${api.formatHour(p.hour)}</td>
              <td class="num">${api.formatNumber(p.predictedPassengers, 0)}</td>
              <td><span class="status-text ${isPeak ? "status-near" : "status-normal"}">${isPeak ? "â— Peak Hour" : "Regular"}</span></td>
            </tr>
          `;
        })
        .join("");
    }
  }

  /* ------------------------------------------------------------------------
     SECTION 4: ROUTE ANALYSIS (Find Route + Selected Route Summary)
     ------------------------------------------------------------------------ */
  function getFilteredSortedRoutes() {
    const list = state.selectedRoute
      ? state.summaries.filter((item) => item.route === state.selectedRoute)
      : [...state.summaries];

    list.sort((a, b) => {
      if (state.routeSort === "route") {
        return a.route.localeCompare(b.route, undefined, { numeric: true });
      }
      if (state.routeSort === "servicePercentage") {
        return (a.servicePercentage ?? Infinity) - (b.servicePercentage ?? Infinity);
      }
      return (b[state.routeSort] ?? -1) - (a[state.routeSort] ?? -1);
    });
    return list;
  }

  function getRouteTierMap() {
    const sorted = [...state.summaries].sort((a, b) => b.totalDemandRaw - a.totalDemandRaw);
    const tierSize = Math.ceil(sorted.length / 3);
    const map = new Map();
    sorted.forEach((item, idx) => {
      if (idx < tierSize) map.set(item.route, { label: "High Demand", cls: "is-high" });
      else if (idx < tierSize * 2) map.set(item.route, { label: "Medium Demand", cls: "is-medium" });
      else map.set(item.route, { label: "Standard", cls: "is-standard" });
    });
    return map;
  }

  function renderSelectedRoutePanel() {
    const panel = document.getElementById("selectedRoutePanel");
    if (!panel) return;
    if (!state.selectedRoute) {
      panel.hidden = true;
      return;
    }

    const r = state.summaries.find((item) => item.route === state.selectedRoute);
    if (!r) {
      panel.hidden = true;
      return;
    }

    const tierMap = getRouteTierMap();
    const tier = tierMap.get(r.route) || { label: "Standard", cls: "is-standard" };

    document.getElementById("selectedRouteTitle").textContent = `Route ${r.route} â€” Complete Route Summary`;
    document.getElementById("selectedRouteTier").textContent = tier.label;
    document.getElementById("selectedRouteSubtitle").textContent =
      `Showing Route ${r.route} across all charts, summary cards, and performance rows (${r.activeHours} of 24 hours recorded).`;

    document.getElementById("selectedRouteKpis").innerHTML = `
      <div class="mini-kpi">
        <span class="mini-kpi-label">Expected Passengers</span>
        <span class="mini-kpi-value">${api.formatNumber(r.totalDemandAlloc)}</span>
        <span class="mini-kpi-sub">Raw forecast sum: ${api.formatNumber(r.totalDemandRaw, 0)}</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Recommended Buses</span>
        <span class="mini-kpi-value" style="color:var(--cyan);">${api.formatNumber(r.allocatedBuses)}</span>
        <span class="mini-kpi-sub">Bus-hour slots (${api.formatNumber(r.capacity)} total cap.)</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Passengers Served</span>
        <span class="mini-kpi-value">${api.formatNumber(r.served)}</span>
        <span class="mini-kpi-sub">${formatPct(r.servicePercentage)} service coverage</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Potentially Not Accommodated</span>
        <span class="mini-kpi-value" style="color:${r.unmet > 0 ? "#fca5a5" : "#00d5d8"};">${api.formatNumber(r.unmet)}</span>
        <span class="mini-kpi-sub">${r.overcrowdedSlots} over-capacity hour${r.overcrowdedSlots === 1 ? "" : "s"}</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Peak-Demand Hour</span>
        <span class="mini-kpi-value" style="color:#fbbf24;">${r.peakHour !== null ? api.formatHour(r.peakHour) : "--"}</span>
        <span class="mini-kpi-sub">${api.formatNumber(r.peakDemand, 0)} expected pax</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Lowest Active Hour</span>
        <span class="mini-kpi-value">${r.lowestActiveHour !== null ? api.formatHour(r.lowestActiveHour) : "--"}</span>
        <span class="mini-kpi-sub">${r.lowestActiveDemand !== null ? `${api.formatNumber(r.lowestActiveDemand, 0)} expected pax` : "No >0 demand hour"}</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Route Utilization</span>
        <span class="mini-kpi-value">${formatUtilization(r.routeUtilizationRatio)}</span>
        <span class="mini-kpi-sub">Total demand Ã· total capacity</span>
      </div>
      <div class="mini-kpi">
        <span class="mini-kpi-label">Peak Hourly Utilization</span>
        <span class="mini-kpi-value">${formatUtilization(r.maxLoadRatio)}</span>
        <span class="mini-kpi-sub">${r.maxLoadHour !== null ? `Recorded at ${api.formatHour(r.maxLoadHour)}` : "--"}</span>
      </div>
    `;

    const missingNote = document.getElementById("selectedRouteMissingNote");
    if (missingNote) {
      if (r.missingHours.length > 0) {
        missingNote.innerHTML = `<strong>Missing hours for Route ${escapeHtml(r.route)}:</strong> No record exists for ${formatMissingHoursList(r.missingHours)}. These gaps are omitted from the chart below and are <strong>not</strong> assumed to have zero demand.`;
        missingNote.hidden = false;
      } else {
        missingNote.hidden = true;
      }
    }

    const openRecsBtn = document.getElementById("openRouteRecsBtn");
    if (openRecsBtn) {
      openRecsBtn.onclick = () => {
        state.recRoute = r.route;
        state.recStatus = "ALL";
        state.recSort = "default";
        state.recPage = 1;
        state.recSearch = "";
        document.getElementById("recRouteSelect").value = r.route;
        document.getElementById("recSortSelect").value = "default";
        document.getElementById("recSearchInput").value = "";
        document.querySelectorAll("[data-rec-status]").forEach((b) => {
          b.classList.toggle("is-active", b.getAttribute("data-rec-status") === "ALL");
        });
        switchSection("recommendations");
      };
    }

    const series24 = api.getHourlySeries24(state.data, r.route);
    charts.renderRouteDetailHourlyChart("routeSelectedHourlyChart", series24);
    panel.hidden = false;
  }

  function renderSchematicRoutes() {
    const container = document.getElementById("schematicRouteContainer");
    if (!container) return;

    const sortedByDemand = [...state.summaries].sort((a, b) => b.totalDemandRaw - a.totalDemandRaw);
    if (sortedByDemand.length === 0) {
      container.innerHTML = `<div class="empty-state">No routes loaded.</div>`;
      return;
    }

    const maxDemand = Math.max(1, sortedByDemand[0].totalDemandRaw);
    const tierSize = Math.ceil(sortedByDemand.length / 3);
    const tiers = [
      { label: "High Demand", color: "#00D5D8", y: 66, items: sortedByDemand.slice(0, tierSize) },
      { label: "Medium Demand", color: "#167DFF", y: 158, items: sortedByDemand.slice(tierSize, tierSize * 2) },
      { label: "Standard Demand", color: "#A78BFA", y: 250, items: sortedByDemand.slice(tierSize * 2) },
    ];

    const width = 880;
    const height = 310;
    const lineStartX = 185;
    const lineEndX = 830;

    const tierSvg = tiers
      .map((tier) => {
        const count = tier.items.length;
        const step = count > 1 ? (lineEndX - lineStartX) / (count - 1) : 0;

        const nodesSvg = tier.items
          .map((item, idx) => {
            const cx = count > 1 ? lineStartX + idx * step : (lineStartX + lineEndX) / 2;
            const ratio = item.totalDemandRaw / maxDemand;
            const r = Math.round(11 + ratio * 15);
            const isSelected = state.selectedRoute === item.route;
            const isCompared = !state.selectedRoute && state.comparedRoutes.includes(item.route);
            const isDimmed = Boolean(state.selectedRoute && !isSelected);
            return `
              <g class="schematic-node ${isDimmed ? "is-dimmed" : ""}" data-schematic-route="${escapeHtml(item.route)}" style="cursor:pointer;" role="button" tabindex="0" aria-label="Open details for Route ${escapeHtml(item.route)}">
                <circle cx="${cx}" cy="${tier.y}" r="${r + (isSelected ? 9 : isCompared ? 6 : 3)}" fill="${tier.color}" fill-opacity="${isSelected ? 0.34 : isCompared ? 0.22 : 0.08}"></circle>
                <circle cx="${cx}" cy="${tier.y}" r="${r}" fill="#0B1324" stroke="${isSelected ? "#FFFFFF" : tier.color}" stroke-width="${isSelected ? 3.5 : isCompared ? 2.8 : 2}"></circle>
                <text x="${cx}" y="${tier.y + 4}" text-anchor="middle" fill="#F1F5F9" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${escapeHtml(item.route)}</text>
                <text x="${cx}" y="${tier.y + r + 16}" text-anchor="middle" fill="#94A3B8" font-family="DM Sans, sans-serif" font-size="11">${api.formatNumber(item.totalDemandRaw, 0)} pax Â· ${formatPct(item.servicePercentage)}</text>
              </g>
            `;
          })
          .join("");

        return `
          <text x="18" y="${tier.y - 4}" fill="${tier.color}" font-family="Plus Jakarta Sans, sans-serif" font-size="12" font-weight="700">${tier.label}</text>
          <text x="18" y="${tier.y + 13}" fill="#64748B" font-family="DM Sans, sans-serif" font-size="10.5">${tier.items.length} route${tier.items.length === 1 ? "" : "s"}</text>
          <line x1="${lineStartX - 24}" y1="${tier.y}" x2="${lineEndX + 20}" y2="${tier.y}" stroke="${tier.color}" stroke-opacity="0.28" stroke-width="3" stroke-linecap="round" stroke-dasharray="6 6"></line>
          ${nodesSvg}
        `;
      })
      .join("");

    container.innerHTML = `
      <svg class="schematic-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Interactive route demand grouping diagram">
        <defs>
          <linearGradient id="hubSpineGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#00D5D8"/>
            <stop offset="50%" stop-color="#167DFF"/>
            <stop offset="100%" stop-color="#A78BFA"/>
          </linearGradient>
        </defs>
        <line x1="158" y1="66" x2="158" y2="250" stroke="url(#hubSpineGrad)" stroke-width="3" stroke-opacity="0.45" stroke-linecap="round"/>
        <circle cx="158" cy="66" r="4" fill="#00D5D8"/>
        <circle cx="158" cy="158" r="4" fill="#167DFF"/>
        <circle cx="158" cy="250" r="4" fill="#A78BFA"/>
        ${tierSvg}
      </svg>
    `;

    container.querySelectorAll("[data-schematic-route]").forEach((node) => {
      const selectNode = () => {
        const rt = node.getAttribute("data-schematic-route");
        openRouteInAnalysis(rt);
      };
      node.addEventListener("click", selectNode);
      node.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectNode();
        }
      });
    });
  }

  function renderRouteSummaryCards(filtered) {
    const container = document.getElementById("routeSummaryCards");
    if (!container) return;

    const tierMap = getRouteTierMap();
    container.innerHTML = filtered
      .map((r) => {
        const isActive = state.selectedRoute === r.route || (!state.selectedRoute && state.comparedRoutes.includes(r.route));
        const pctVal = r.servicePercentage;
        const pct = pctVal !== null && Number.isFinite(pctVal) ? Math.max(0, Math.min(100, pctVal)) : 0;
        const barCls =
          pctVal === null || !Number.isFinite(pctVal)
            ? "is-muted"
            : pct < 20
            ? "is-danger"
            : pct < 80
            ? "is-warn"
            : "is-normal";
        const tier = tierMap.get(r.route) || { label: "Standard", cls: "is-standard" };
        return `
          <button
            type="button"
            class="route-summary-card ${isActive ? "is-active" : ""}"
            data-card-route="${escapeHtml(r.route)}"
            aria-pressed="${state.selectedRoute === r.route}"
          >
            <div class="route-card-head">
              <span class="route-card-name">Route ${escapeHtml(r.route)}</span>
              <span class="tier-tag ${tier.cls}">${tier.label}</span>
            </div>
            <div class="route-card-meta">
              <span>${api.formatNumber(r.totalDemandRaw, 0)} expected pax</span>
              <span>Peak ${r.peakHour !== null ? api.formatHour(r.peakHour) : "--"}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${barCls}" style="width:${pct.toFixed(1)}%;"></div>
            </div>
            <div class="route-card-meta">
              <span>${formatPct(r.servicePercentage)} served</span>
              <span>${formatUtilization(r.routeUtilizationRatio)} util</span>
            </div>
          </button>
        `;
      })
      .join("");

    container.querySelectorAll("[data-card-route]").forEach((card) => {
      card.addEventListener("click", () => {
        openRouteInAnalysis(card.getAttribute("data-card-route"));
      });
    });
  }

  function toggleComparedRoute(rt) {
    if (state.selectedRoute) {
      openRouteInAnalysis(rt);
      return;
    }
    const idx = state.comparedRoutes.indexOf(rt);
    if (idx >= 0) {
      if (state.comparedRoutes.length > 1) {
        state.comparedRoutes.splice(idx, 1);
      }
    } else {
      if (state.comparedRoutes.length >= 4) {
        state.comparedRoutes.shift();
      }
      state.comparedRoutes.push(rt);
    }
    renderRouteAnalysis();
  }

  function renderRouteComparisonToggles() {
    const container = document.getElementById("routeCompareToggles");
    const routesToShow = state.selectedRoute ? [state.selectedRoute] : state.comparedRoutes;
    container.innerHTML = state.data.routes
      .map((rt) => {
        const active = routesToShow.includes(rt);
        return `
          <button
            type="button"
            class="route-toggle-btn ${active ? "is-active" : ""}"
            data-toggle-route="${escapeHtml(rt)}"
            aria-pressed="${active}"
          >
            Route ${escapeHtml(rt)}
          </button>
        `;
      })
      .join("");

    container.querySelectorAll("[data-toggle-route]").forEach((btn) => {
      btn.addEventListener("click", () => {
        toggleComparedRoute(btn.getAttribute("data-toggle-route"));
      });
    });
  }

  function renderRouteAnalysis() {
    const filtered = getFilteredSortedRoutes();
    const titleMap = {
      totalDemandRaw: state.selectedRoute
        ? `Expected Passengers â€” Route ${state.selectedRoute}`
        : "Expected Passengers Across Routes",
      avgLoadRatio: state.selectedRoute
        ? `Route Capacity Utilization (%) â€” Route ${state.selectedRoute}`
        : "Route Capacity Utilization (%) Across Routes",
      servicePercentage: state.selectedRoute
        ? `Passengers Served (%) â€” Route ${state.selectedRoute}`
        : "Passengers Served (%) Across Routes",
    };

    document.getElementById("routeBarTitle").textContent =
      titleMap[state.routeMetric] || "Route Comparison";

    renderSelectedRoutePanel();
    renderSchematicRoutes();
    renderRouteSummaryCards(filtered);
    renderRouteComparisonToggles();

    const activeLineRoutes = state.selectedRoute ? [state.selectedRoute] : state.comparedRoutes;
    charts.renderRouteComparisonBar("routeCompareBarChart", filtered, state.routeMetric);
    charts.renderMultiRouteHourlyChart(
      "routeMultiLineChart",
      state.data,
      activeLineRoutes
    );

    const tbody = document.getElementById("routeAnalysisTableBody");
    tbody.innerHTML = filtered
      .map(
        (r) => `
        <tr class="is-clickable-row ${state.selectedRoute === r.route ? "is-selected-row" : ""}" data-row-route="${escapeHtml(r.route)}">
          <td><strong>Route ${escapeHtml(r.route)}</strong></td>
          <td class="num">${api.formatNumber(r.totalDemandAlloc)}</td>
          <td class="num">${api.formatNumber(r.allocatedBuses)}</td>
          <td class="num">${r.scheduledRequired !== null ? api.formatNumber(r.scheduledRequired) : "--"}</td>
          <td class="num">${api.formatNumber(r.served)}</td>
          <td class="num">${api.formatNumber(r.unmet)}</td>
          <td class="num">${formatPct(r.servicePercentage)}</td>
          <td class="num">${formatUtilization(r.maxLoadRatio)}</td>
          <td class="num">${r.overcrowdedSlots} / ${r.activeHours}</td>
        </tr>
      `
      )
      .join("");

    tbody.querySelectorAll("tr[data-row-route]").forEach((tr) => {
      tr.addEventListener("click", () => {
        openRouteInAnalysis(tr.getAttribute("data-row-route"));
      });
    });
  }

  /* ------------------------------------------------------------------------
     SECTION 5: STOP ANALYSIS (DEMO HEATMAP)
     ------------------------------------------------------------------------ */
  function heatColor(ratio) {
    if (ratio <= 0.02) return { bg: "#142238", fg: "#64748B" };
    if (ratio < 0.2) return { bg: "#1E3A5F", fg: "#CBD5E1" };
    if (ratio < 0.4) return { bg: "#167DFF", fg: "#F1F5F9" };
    if (ratio < 0.62) return { bg: "#5B5BD6", fg: "#F8FAFC" };
    if (ratio < 0.82) return { bg: "#009FA8", fg: "#06101C" };
    return { bg: "#00D5D8", fg: "#06101C" };
  }

  function renderStopAnalysis() {
    const hasPred = state.data.predictions.length > 0;
    const predErr = state.data.meta?.datasetStatus?.predictions?.error;
    if (!hasPred) {
      setDatasetNotice(
        "stopsUnavailableNote",
        "stopsUnavailableNoteText",
        true,
        `Stop analysis requires forecast data: ${predErr || "route_hour_predictions.csv could not be loaded."}`
      );
      const container = document.getElementById("stopHeatmapContainer");
      if (container) {
        container.innerHTML =
          `<div class="empty-state is-unavailable">Data unavailable â€” load route_hour_predictions.csv to view the illustrative stop breakdown.</div>`;
      }
      charts.destroyChart("stopTotalsChart");
      return;
    }
    setDatasetNotice("stopsUnavailableNote", "stopsUnavailableNoteText", false);

    const route = state.stopRoute || state.data.routes[0];
    const result = api.getDemoStopAnalysis(state.data, route);

    let minHour = 0;
    let maxHour = 23;
    if (state.stopWindow === "morning") {
      minHour = 4;
      maxHour = 11;
    } else if (state.stopWindow === "midday") {
      minHour = 11;
      maxHour = 17;
    } else if (state.stopWindow === "evening") {
      minHour = 17;
      maxHour = 23;
    }

    const visibleIndices = [];
    result.hours.forEach((h, idx) => {
      if (h >= minHour && h <= maxHour) visibleIndices.push(idx);
    });

    document.getElementById("stopHeatmapTitle").textContent =
      `Route ${route} â€” Stop Demand by Hour (Illustrative Demo)`;
    document.getElementById("heatmapMinLabel").textContent = "Low (0)";
    document.getElementById("heatmapMaxLabel").textContent =
      `High (${api.formatNumber(result.maxCell)} pax/hr)`;

    const container = document.getElementById("stopHeatmapContainer");
    const tooltip = document.getElementById("heatmapTooltip");

    if (visibleIndices.length === 0) {
      container.innerHTML =
        `<div class="empty-state">No recorded hours for Route ${escapeHtml(
          route
        )} in the selected window.</div>`;
    } else {
      const headerCols = visibleIndices
        .map((idx) => `<th>${String(result.hours[idx]).padStart(2, "0")}</th>`)
        .join("");

      const bodyRows = result.stops
        .map((stop) => {
          const cells = visibleIndices
            .map((idx) => {
              const cell = stop.hourlyValues[idx];
              const ratio = result.maxCell > 0 ? cell.passengers / result.maxCell : 0;
              const palette = heatColor(ratio);
              return `
                <td
                  class="heatmap-cell"
                  style="background:${palette.bg};color:${palette.fg};"
                  data-stop="${escapeHtml(stop.shortName)}"
                  data-hour="${api.formatHour(cell.hour)}"
                  data-pax="${cell.passengers}"
                  data-share="${cell.sharePct.toFixed(1)}"
                >
                  ${cell.passengers}
                </td>
              `;
            })
            .join("");
          return `
            <tr>
              <th class="stop-col" scope="row">${escapeHtml(stop.shortName)}</th>
              ${cells}
            </tr>
          `;
        })
        .join("");

      container.innerHTML = `
        <table class="heatmap-table" aria-label="Stop demand heatmap for Route ${escapeHtml(
          route
        )}">
          <thead>
            <tr>
              <th class="stop-col">Example Stop Name</th>
              ${headerCols}
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      `;

      container.querySelectorAll(".heatmap-cell").forEach((cell) => {
        cell.addEventListener("mouseenter", (e) => {
          const stop = cell.getAttribute("data-stop");
          const hour = cell.getAttribute("data-hour");
          const pax = Number(cell.getAttribute("data-pax")).toLocaleString();
          const share = cell.getAttribute("data-share");
          tooltip.innerHTML = `<strong>${escapeHtml(stop)}</strong><br>${hour} Â· ~${pax} expected boardings (${share}% of route hour)<br><span style="color:#94a3b8;">Demo split summing to real route total</span>`;
          tooltip.hidden = false;
          positionTooltip(e, tooltip);
        });
        cell.addEventListener("mousemove", (e) => positionTooltip(e, tooltip));
        cell.addEventListener("mouseleave", () => {
          tooltip.hidden = true;
        });
      });
    }

    charts.renderStopTotalsChart("stopTotalsChart", result.stopTotals);
  }

  function positionTooltip(event, tooltip) {
    const offset = 14;
    let x = event.clientX + offset;
    let y = event.clientY + offset;
    const rect = tooltip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 12) {
      x = event.clientX - rect.width - offset;
    }
    if (y + rect.height > window.innerHeight - 12) {
      y = event.clientY - rect.height - offset;
    }
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  /* ------------------------------------------------------------------------
     SECTION 6: FLEET PLANNING SCENARIOS (ILLUSTRATIVE SIMULATION)
     ------------------------------------------------------------------------ */
  function formatDelta(diff, unit, invertGood) {
    if (diff === null || diff === undefined || !Number.isFinite(diff)) return "vs current plan";
    if (Math.abs(diff) < 0.05) return "Same as current plan";
    const sign = diff > 0 ? "+" : "";
    const isGood = invertGood ? diff < 0 : diff > 0;
    const cls = isGood ? "kpi-delta-positive" : "kpi-delta-negative";
    return `<span class="${cls}">${sign}${diff}${unit}</span> vs current plan`;
  }

  function renderSimulation(isManualRun) {
    const hasAlloc = state.data.allocations.length > 0;
    const allocErr = state.data.meta?.datasetStatus?.allocations?.error;
    if (!hasAlloc) {
      setDatasetNotice(
        "simUnavailableNote",
        "simUnavailableNoteText",
        true,
        `Fleet planning scenarios require bus allocation data: ${allocErr || "allocation_results.csv could not be loaded."}`
      );
      ["simServiceRate", "simServed", "simUnmet", "simOvercrowded", "simAvgLoad"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = "--";
      });
      const tbody = document.getElementById("simTableBody");
      if (tbody) {
        tbody.innerHTML =
          `<tr><td colspan="10" style="text-align:center;color:#94a3b8;padding:24px;">Data unavailable â€” allocation_results.csv did not load.</td></tr>`;
      }
      charts.destroyChart("simServiceChart");
      charts.destroyChart("simUnmetChart");
      return;
    }
    setDatasetNotice("simUnavailableNote", "simUnavailableNoteText", false);

    const result = api.runDemoSimulation(state.data, {
      fleetPerHour: state.simFleet,
      busCapacity: state.simCap,
      strategy: state.simStrategy,
      routeFilter: state.simRoute,
    });
    state.simResult = result;

    if (isManualRun) state.simHasManualRun = true;

    const base = result.baseline;
    const sim = result.simulated;

    document.getElementById("simCurrFleetVal").textContent = `${result.params.currentFleetPeak} buses/hr`;
    document.getElementById("simModFleetVal").textContent = `${result.params.fleetPerHour} buses/hr`;
    document.getElementById("simCurrCapVal").textContent = `${result.params.currentBusCapacity} pax`;
    document.getElementById("simModCapVal").textContent = `${result.params.busCapacity} pax`;

    const noteEl = document.getElementById("simLastRunNote");
    if (noteEl) {
      const stratLabel =
        state.simStrategy === "equal" ? "Split evenly" : "Prioritize busiest routes";
      const timeStr = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      noteEl.textContent = state.simHasManualRun
        ? `Illustrative run (${timeStr}): ${state.simFleet} buses/hr Â· ${state.simCap} pax/bus Â· ${stratLabel}`
        : `Previewing ${state.simFleet} buses/hr Â· ${state.simCap} pax/bus Â· ${stratLabel}`;
    }

    const plainEl = document.getElementById("simPlainSummary");
    if (plainEl) {
      const unmetDiff = sim.unmet - base.unmet;
      const pctDiff = result.coverageChangePct;
      if (Math.abs(unmetDiff) < 1 && Math.abs(pctDiff) < 0.1) {
        plainEl.innerHTML = `<strong>Illustrative simulation:</strong> With <strong>${state.simFleet} buses/hr</strong> at <strong>${state.simCap} pax/bus</strong>, estimated coverage is <strong>${sim.servicePct.toFixed(1)}%</strong> (${api.formatNumber(sim.served)} accommodated, ${api.formatNumber(sim.unmet)} potentially not accommodated) â€” matching the current plan baseline. <em>Does not modify real depot schedules.</em>`;
      } else if (unmetDiff < 0) {
        plainEl.innerHTML = `<strong>Illustrative improvement:</strong> Compared to the current CSV plan, this scenario could accommodate <strong>${api.formatNumber(Math.abs(unmetDiff))} more passengers</strong> (${pctDiff > 0 ? "+" : ""}${pctDiff.toFixed(1)}% coverage change, reaching <strong>${sim.servicePct.toFixed(1)}%</strong>). <em>Browser-side heuristic only â€” not an official OR-Tools result.</em>`;
      } else {
        plainEl.innerHTML = `<strong>Illustrative capacity shortfall:</strong> Compared to the current CSV plan, this scenario could leave <strong>${api.formatNumber(unmetDiff)} more passengers</strong> potentially not accommodated (${pctDiff.toFixed(1)}% coverage change, dropping to <strong>${sim.servicePct.toFixed(1)}%</strong>). <em>Browser-side heuristic only â€” not an official OR-Tools result.</em>`;
      }
    }

    animateCounter(document.getElementById("simServiceRate"), sim.servicePct, {
      decimals: 1,
      suffix: "%",
      duration: 340,
    });
    document.getElementById("simServiceDelta").innerHTML = formatDelta(
      Number(result.coverageChangePct.toFixed(1)),
      "%",
      false
    );

    animateCounter(document.getElementById("simServed"), sim.served, { duration: 340 });
    document.getElementById("simServedDelta").innerHTML = formatDelta(
      sim.served - base.served,
      "",
      false
    );

    animateCounter(document.getElementById("simUnmet"), sim.unmet, { duration: 340 });
    document.getElementById("simUnmetDelta").innerHTML = formatDelta(
      sim.unmet - base.unmet,
      "",
      true
    );

    animateCounter(document.getElementById("simOvercrowded"), sim.overcrowded, { duration: 340 });
    document.getElementById("simOverDelta").innerHTML = formatDelta(
      sim.overcrowded - base.overcrowded,
      " hrs",
      true
    );

    animateCounter(
      document.getElementById("simAvgLoad"),
      sim.utilizationRatio !== null ? sim.utilizationRatio * 100 : null,
      { decimals: 0, suffix: "%", duration: 340 }
    );
    document.getElementById("simLoadDelta").innerHTML =
      sim.utilizationRatio !== null && base.utilizationRatio !== null
        ? formatDelta(Math.round((sim.utilizationRatio - base.utilizationRatio) * 100), "%", true)
        : "Total demand Ã· capacity";

    charts.renderSimulationServiceChart("simServiceChart", result.byRoute);
    charts.renderSimulationUnmetChart("simUnmetChart", result.byHour);

    const rows = result.rows;
    const pageSize = state.prefs.pageSize || 20;
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (state.simPage > totalPages) state.simPage = totalPages;
    const start = (state.simPage - 1) * pageSize;
    const pageRows = rows.slice(start, start + pageSize);

    const tbody = document.getElementById("simTableBody");
    tbody.innerHTML = pageRows
      .map((r) => {
        const st = statusLabel(r.simStatus);
        return `
          <tr>
            <td><strong>Route ${escapeHtml(r.route)}</strong></td>
            <td class="num">${api.formatHour(r.hour)}</td>
            <td class="num">${api.formatNumber(r.predictedPassengers)}</td>
            <td class="num">${r.allocatedBuses}</td>
            <td class="num"><strong>${r.simBuses}</strong></td>
            <td class="num">${api.formatNumber(r.simServed)}</td>
            <td class="num">${api.formatNumber(r.simUnmet)}</td>
            <td class="num">${r.simServicePct.toFixed(1)}%</td>
            <td class="num">${formatUtilization(r.simLoadRatio)}</td>
            <td><span class="status-text ${st.cls}">${st.text}</span></td>
          </tr>
        `;
      })
      .join("");

    document.getElementById("simTableSummary").textContent =
      `Showing ${start + 1}â€“${Math.min(start + pageSize, rows.length)} of ${rows.length} scenario rows`;
    document.getElementById("simPageIndicator").textContent = `Page ${state.simPage} / ${totalPages}`;
    document.getElementById("simPrevBtn").disabled = state.simPage <= 1;
    document.getElementById("simNextBtn").disabled = state.simPage >= totalPages;
  }

  /* ------------------------------------------------------------------------
     SECTION 7: SETTINGS
     ------------------------------------------------------------------------ */
  function renderSettings() {
    const modeEl = document.getElementById("settingModeVal");
    if (modeEl && api.config) modeEl.textContent = api.config.mode;

    const ds = state.data?.meta?.datasetStatus;
    const predEl = document.getElementById("settingPredStatus");
    if (predEl) {
      if (ds?.predictions?.ok) {
        predEl.textContent = `Loaded (${ds.predictions.count} rows)`;
        predEl.style.color = "var(--status-ok)";
      } else {
        predEl.textContent = "Unavailable";
        predEl.style.color = "var(--status-muted)";
      }
    }

    const allocEl = document.getElementById("settingAllocStatus");
    if (allocEl) {
      if (ds?.allocations?.ok) {
        allocEl.textContent = `Loaded (${ds.allocations.count} rows)`;
        allocEl.style.color = "var(--status-ok)";
      } else {
        allocEl.textContent = "Unavailable";
        allocEl.style.color = "var(--status-muted)";
      }
    }

    const peakEl = document.getElementById("settingPeakThreshold");
    if (peakEl) peakEl.value = String(state.prefs.defaultPeakThreshold);

    const sizeEl = document.getElementById("settingPageSize");
    if (sizeEl) sizeEl.value = String(state.prefs.pageSize);

    const collapseEl = document.getElementById("settingCollapseSidebar");
    if (collapseEl) collapseEl.checked = Boolean(state.prefs.collapseSidebar);
  }

  /* ------------------------------------------------------------------------
     CONTROLS & EXPORT
     ------------------------------------------------------------------------ */
  function populateRouteDropdowns() {
    const routes = state.data.routes;
    const allOptions =
      `<option value="ALL">All Routes (${routes.length})</option>` +
      routes
        .map((r) => `<option value="${escapeHtml(r)}">Route ${escapeHtml(r)}</option>`)
        .join("");

    const singleOptions = routes
      .map((r) => `<option value="${escapeHtml(r)}">Route ${escapeHtml(r)}</option>`)
      .join("");

    document.getElementById("forecastRouteSelect").innerHTML = allOptions;
    document.getElementById("recRouteSelect").innerHTML = allOptions;
    document.getElementById("simRouteSelect").innerHTML = allOptions;
    document.getElementById("stopRouteSelect").innerHTML = singleOptions;

    state.stopRoute = routes.includes("219I") ? "219I" : routes[0];
    document.getElementById("stopRouteSelect").value = state.stopRoute;

    state.comparedRoutes = ["219I", "10H", "272G", "5K"].filter((r) => routes.includes(r));
    if (state.comparedRoutes.length === 0) {
      state.comparedRoutes = routes.slice(0, 3);
    }

    document.getElementById("forecastPeakSelect").value = String(state.forecastPeakThreshold);
  }

  function wireControls() {
    if (state.controlsWired) return;
    state.controlsWired = true;

    // Global Jump to route autocomplete
    attachRouteAutocomplete({
      inputId: "globalRouteSearch",
      listId: "globalRouteSuggestions",
      feedbackId: "globalSearchFeedback",
      onSelect: (rt) => openRouteInAnalysis(rt),
      onClear: () => clearSelectedRouteFilter(),
    });

    // Route Analysis Find Route autocomplete
    attachRouteAutocomplete({
      inputId: "routeSearchInput",
      listId: "routeSearchSuggestions",
      feedbackId: "routeNotFoundMsg",
      onSelect: (rt) => openRouteInAnalysis(rt),
      onClear: () => clearSelectedRouteFilter(),
      onInputEmpty: () => {
        if (state.selectedRoute) clearSelectedRouteFilter();
      },
    });

    document.getElementById("routeClearBtn").addEventListener("click", clearSelectedRouteFilter);
    document.getElementById("selectedRouteClearBtn").addEventListener("click", clearSelectedRouteFilter);
    document.getElementById("dismissSectionErrorBtn").addEventListener("click", clearSectionError);

    // Forecast controls
    document.getElementById("forecastRouteSelect").addEventListener("change", (e) => {
      state.forecastRoute = e.target.value;
      renderForecast();
    });
    document.getElementById("forecastWindowSelect").addEventListener("change", (e) => {
      state.forecastWindow = e.target.value;
      renderForecast();
    });
    document.getElementById("forecastPeakSelect").addEventListener("change", (e) => {
      state.forecastPeakThreshold = Number(e.target.value);
      renderForecast();
    });

    // Route Analysis controls
    document.getElementById("routeSortSelect").addEventListener("change", (e) => {
      state.routeSort = e.target.value;
      renderRouteAnalysis();
    });
    document.querySelectorAll("[data-route-metric]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.routeMetric = btn.getAttribute("data-route-metric");
        document.querySelectorAll("[data-route-metric]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderRouteAnalysis();
      });
    });

    // Stop Analysis controls
    document.getElementById("stopRouteSelect").addEventListener("change", (e) => {
      state.stopRoute = e.target.value;
      renderStopAnalysis();
    });
    document.getElementById("stopWindowSelect").addEventListener("change", (e) => {
      state.stopWindow = e.target.value;
      renderStopAnalysis();
    });

    // Bus Recommendations controls
    document.getElementById("recSearchInput").addEventListener("input", (e) => {
      state.recSearch = e.target.value;
      state.recPage = 1;
      renderRecommendations();
    });
    document.getElementById("recRouteSelect").addEventListener("change", (e) => {
      state.recRoute = e.target.value;
      state.recPage = 1;
      renderRecommendations();
    });
    document.getElementById("recSortSelect").addEventListener("change", (e) => {
      state.recSort = e.target.value;
      state.recPage = 1;
      renderRecommendations();
    });
    document.querySelectorAll("[data-rec-col-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-rec-col-sort");
        state.recSort = key;
        state.recPage = 1;
        const sortSelect = document.getElementById("recSortSelect");
        if (sortSelect) sortSelect.value = key;
        renderRecommendations();
      });
    });
    document.querySelectorAll("[data-rec-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.recStatus = btn.getAttribute("data-rec-status");
        state.recPage = 1;
        document.querySelectorAll("[data-rec-status]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderRecommendations();
      });
    });
    document.getElementById("recDetailCloseBtn").addEventListener("click", () => {
      state.recSelectedKey = null;
      renderRecDetailDrawer(null);
      document.querySelectorAll("#recTableBody tr.is-selected-row").forEach((r) => {
        r.classList.remove("is-selected-row");
      });
    });
    document.getElementById("recPrevBtn").addEventListener("click", () => {
      if (state.recPage > 1) {
        state.recPage--;
        renderRecommendations();
      }
    });
    document.getElementById("recNextBtn").addEventListener("click", () => {
      state.recPage++;
      renderRecommendations();
    });

    // Fleet Planning Scenarios controls
    const fleetSlider = document.getElementById("simFleetSlider");
    const fleetNumber = document.getElementById("simFleetNumber");
    const capSlider = document.getElementById("simCapSlider");
    const capNumber = document.getElementById("simCapNumber");

    function updateFleet(val, manual) {
      const clamped = Math.max(10, Math.min(260, Math.round(Number(val) || 20)));
      state.simFleet = clamped;
      state.simPage = 1;
      fleetSlider.value = String(clamped);
      fleetNumber.value = String(clamped);
      renderSimulation(Boolean(manual));
    }

    function updateCap(val, manual) {
      const clamped = Math.max(25, Math.min(120, Math.round(Number(val) || 50)));
      state.simCap = clamped;
      state.simPage = 1;
      capSlider.value = String(clamped);
      capNumber.value = String(clamped);
      renderSimulation(Boolean(manual));
    }

    fleetSlider.addEventListener("input", (e) => updateFleet(e.target.value, false));
    fleetNumber.addEventListener("change", (e) => updateFleet(e.target.value, false));
    capSlider.addEventListener("input", (e) => updateCap(e.target.value, false));
    capNumber.addEventListener("change", (e) => updateCap(e.target.value, false));

    document.getElementById("simStrategySelect").addEventListener("change", (e) => {
      state.simStrategy = e.target.value;
      state.simPage = 1;
      renderSimulation(false);
    });
    document.getElementById("simRouteSelect").addEventListener("change", (e) => {
      state.simRoute = e.target.value;
      state.simPage = 1;
      renderSimulation(false);
    });
    document.getElementById("runSimulationBtn").addEventListener("click", () => {
      state.simPage = 1;
      renderSimulation(true);
    });
    document.getElementById("simResetBtn").addEventListener("click", () => {
      const summary = api.getOverviewSummary(state.data);
      state.simStrategy = "proportional";
      state.simRoute = "ALL";
      state.simHasManualRun = false;
      document.getElementById("simStrategySelect").value = "proportional";
      document.getElementById("simRouteSelect").value = "ALL";
      updateCap(summary.baselineBusCapacity || 50, false);
      updateFleet(summary.maxHourlyFleet || 20, false);
    });
    document.getElementById("simPrevBtn").addEventListener("click", () => {
      if (state.simPage > 1) {
        state.simPage--;
        renderSimulation(false);
      }
    });
    document.getElementById("simNextBtn").addEventListener("click", () => {
      state.simPage++;
      renderSimulation(false);
    });

    // Settings controls
    document.getElementById("settingPeakThreshold").addEventListener("change", (e) => {
      const val = Number(e.target.value);
      state.prefs.defaultPeakThreshold = val;
      state.forecastPeakThreshold = val;
      document.getElementById("forecastPeakSelect").value = String(val);
      savePrefs();
    });
    document.getElementById("settingPageSize").addEventListener("change", (e) => {
      state.prefs.pageSize = Number(e.target.value);
      state.recPage = 1;
      state.simPage = 1;
      savePrefs();
    });
    document.getElementById("settingCollapseSidebar").addEventListener("change", (e) => {
      applySidebarCollapsed(e.target.checked);
    });
    document.getElementById("reloadCsvBtn").addEventListener("click", () => {
      loadAndRender(true);
    });
    document.getElementById("clearLocalPrefsBtn").addEventListener("click", () => {
      try {
        localStorage.removeItem(PREFS_KEY);
        localStorage.removeItem(SIDEBAR_KEY);
        localStorage.removeItem(REMEMBER_KEY);
      } catch (_) {}
      state.prefs = { ...DEFAULT_PREFS };
      state.forecastPeakThreshold = DEFAULT_PREFS.defaultPeakThreshold;
      state.recPage = 1;
      state.simPage = 1;
      document.getElementById("forecastPeakSelect").value = String(DEFAULT_PREFS.defaultPeakThreshold);
      applySidebarCollapsed(false);
      renderSettings();
    });

    // Global CSV Export
    document.getElementById("exportActiveCsvBtn").addEventListener("click", () => {
      if (!state.data) return;
      if (state.activeSection === "simulation" && state.simResult) {
        api.exportRowsToCsv(
          [
            "route_short_name",
            "hour",
            "expected_passengers",
            "current_recommended_buses",
            "scenario_buses",
            "scenario_capacity",
            "scenario_passengers_served",
            "scenario_not_accommodated",
            "scenario_service_pct",
            "scenario_utilization_pct",
            "scenario_status",
          ],
          state.simResult.rows.map((r) => [
            r.route,
            r.hour,
            r.predictedPassengers,
            r.allocatedBuses,
            r.simBuses,
            r.simCapacity,
            r.simServed,
            r.simUnmet,
            r.simServicePct.toFixed(1),
            r.simLoadRatio !== null ? Math.round(r.simLoadRatio * 100) : "N/A",
            r.simStatus,
          ]),
          `smartmove_fleet_scenario_fleet${state.simFleet}_cap${state.simCap}.csv`
        );
        return;
      }

      const rows =
        state.activeSection === "recommendations"
          ? state.recFilteredRows
          : state.data.allocations;

      api.exportRowsToCsv(
        [
          "route_short_name",
          "hour",
          "expected_passengers",
          "recommended_buses",
          "bus_capacity",
          "total_capacity",
          "passengers_served",
          "passengers_not_accommodated",
          "service_percentage",
          "capacity_utilization_pct",
          "capacity_status",
          "scheduled_buses_recorded",
        ],
        rows.map((r) => [
          r.route,
          r.hour,
          r.predictedPassengers,
          r.allocatedBuses,
          r.busCapacity,
          r.allocatedCapacity,
          r.servedPassengers,
          r.unmetPassengers,
          r.servicePercentage,
          r.loadRatio !== null ? Math.round(r.loadRatio * 100) : "N/A",
          r.overcrowdingStatus,
          r.scheduledBusesRequired !== null ? r.scheduledBusesRequired : "",
        ]),
        "smartmove_bus_allocation_recommendations.csv"
      );
    });

    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => charts.resizeAll(), 120);
    });
  }

  async function boot() {
    // Check login before loading the dashboard
  if (!(await requireLogin())) return;

    loadPrefs();
    initHeaderMeta();
    bindSignOut();
    const closeDrawer = wireSidebar();
    wireHeaderPopovers(closeDrawer);

    document.querySelectorAll(".nav-item[data-section]").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchSection(btn.getAttribute("data-section"), closeDrawer);
      });
    });

    document.getElementById("retryLoadBtn").addEventListener("click", () => loadAndRender(true));
    document.querySelectorAll("[data-retry-load]").forEach((btn) => {
      btn.addEventListener("click", () => loadAndRender(true));
    });

    await loadAndRender(false);
}
  async function loadAndRender(forceRefresh) {
    const loadingEl = document.getElementById("globalLoadingState");
    const errBanner = document.getElementById("globalErrorBanner");
    const errText = document.getElementById("globalErrorText");
    const sourceTitle = document.getElementById("sidebarSourceTitle");
    const sourceSub = document.getElementById("sidebarSourceSub");

    loadingEl.hidden = false;
    errBanner.hidden = true;
    clearSectionError();

    let loadedData = null;
    try {
      loadedData = await api.loadAllData(forceRefresh);
    } catch (err) {
      loadingEl.hidden = true;
      errBanner.hidden = false;
      errText.textContent = ` ${err.message}`;
      sourceTitle.textContent = "Data Unavailable";
      sourceSub.textContent = "Could not load CSV files";
      return;
    }

    // Data loaded successfully â€” separate render errors from load errors
    state.data = loadedData;
    state.summaries = api.getRouteSummaries(loadedData);

    const summary = api.getOverviewSummary(loadedData);
    state.simFleet = summary.maxHourlyFleet || 20;
    state.simCap = summary.baselineBusCapacity || 50;
    document.getElementById("simFleetSlider").value = String(state.simFleet);
    document.getElementById("simFleetNumber").value = String(state.simFleet);
    document.getElementById("simCapSlider").value = String(state.simCap);
    document.getElementById("simCapNumber").value = String(state.simCap);

    populateRouteDropdowns();
    populateNotifications();
    wireControls();

    const ds = loadedData.meta?.datasetStatus;
    if (ds?.predictions?.ok && ds?.allocations?.ok) {
      sourceTitle.textContent = "Planning Data Ready";
      sourceSub.textContent = `${loadedData.routes.length} routes Â· ${loadedData.meta.recordCount}/${loadedData.meta.expectedGridCount} hrs`;
    } else {
      sourceTitle.textContent = "Partial Data Loaded";
      sourceSub.textContent = `${loadedData.routes.length} routes Â· 1 CSV unavailable`;
    }

    loadingEl.hidden = true;
    switchSection(state.activeSection);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
