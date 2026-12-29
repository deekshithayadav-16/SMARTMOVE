/**
 * SMARTMOVE AI — Welcome Page Script (welcome.js)
 *
 * Loads summary totals through SMARTMOVE_API and animates
 * the welcome page statistics smoothly.
 *
 * IMPORTANT:
 * - Uses the centralized data access layer (SMARTMOVE_API).
 * - In API mode, summary data comes from the Flask backend,
 *   which runs the Linear Regression and OR-Tools pipeline.
 * - CSV mode remains available as an alternative data source.
 */

(function () {
  "use strict";

  function animateValue(el, target, options) {
    if (!el) return;
    const decimals = options?.decimals || 0;
    const suffix = options?.suffix || "";
    const duration = 900;

    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = `${window.SMARTMOVE_API.formatNumber(target, decimals)}${suffix}`;
      return;
    }

    const startTime = performance.now();
    function step(now) {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = target * eased;
      el.textContent = `${window.SMARTMOVE_API.formatNumber(current, decimals)}${suffix}`;
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        el.textContent = `${window.SMARTMOVE_API.formatNumber(target, decimals)}${suffix}`;
      }
    }
    requestAnimationFrame(step);
  }

  async function populateWelcomeMetrics() {
    const routesEl = document.getElementById("metricRoutes");
    const demandEl = document.getElementById("metricDemand");
    const allocEl = document.getElementById("metricAlloc");
    const serviceEl = document.getElementById("metricService");
    const noteEl = document.getElementById("metricSourceNote");

    if (!window.SMARTMOVE_API || !routesEl) return;

    try {
      const data = await window.SMARTMOVE_API.loadAllData();
      const summary = window.SMARTMOVE_API.getOverviewSummary(data);

      animateValue(routesEl, summary.totalRoutes, { decimals: 0 });
      animateValue(demandEl, summary.totalPredictedAlloc, { decimals: 0 });
      animateValue(allocEl, summary.totalAllocatedBuses, { decimals: 0 });
      animateValue(serviceEl, summary.servicePercentage, { decimals: 2, suffix: "%" });

      if (noteEl) {
        noteEl.textContent = `${summary.totalRecords} route-hour records · Supplied CSV files`;
      }
    } catch (err) {
      routesEl.textContent = "--";
      demandEl.textContent = "--";
      allocEl.textContent = "--";
      serviceEl.textContent = "--";
      if (noteEl) {
        noteEl.textContent = "Preview CSV files unavailable when opened directly from disk.";
      }
    }
  }

  document.addEventListener("DOMContentLoaded", populateWelcomeMetrics);
})();
