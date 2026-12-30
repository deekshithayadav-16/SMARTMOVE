/**
 * SMARTMOVE AI — Dark Futuristic Chart.js Module (charts.js)
 *
 * Uses the dark smart-mobility palette (#00D5D8 cyan, #167DFF electric blue,
 * #A78BFA violet, #FBBF24 amber peaks, #F87171 unmet/overcrowded) with
 * vertical gradient area fills, subtle gridlines, and dark glass tooltips.
 */

(function (window) {
  "use strict";

  const PALETTE = {
    cyan: "#00D5D8",
    cyanGlow: "rgba(0, 213, 216, 0.28)",
    blue: "#167DFF",
    blueGlow: "rgba(22, 125, 255, 0.24)",
    violet: "#A78BFA",
    violetSoft: "rgba(167, 139, 250, 0.2)",
    amber: "#FBBF24",
    green: "#34D399",
    grey: "#64748B",
    red: "#F87171",
    redBar: "rgba(248, 113, 113, 0.72)",
    mutedBar: "rgba(148, 163, 184, 0.34)",
    tick: "#94A3B8",
    legend: "#CBD5E1",
    grid: "rgba(148, 163, 184, 0.11)",
    routeColors: ["#00D5D8", "#167DFF", "#A78BFA", "#FBBF24"],
  };

  const instances = new Map();

  function toRoundOrNull(val) {
    if (val === null || val === undefined) return null;
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  function toFixedOrNull(val, decimals) {
    if (val === null || val === undefined) return null;
    const n = Number(val);
    return Number.isFinite(n) ? Number(n.toFixed(decimals === undefined ? 1 : decimals)) : null;
  }

  function destroyChart(canvasId) {
    if (instances.has(canvasId)) {
      try {
        instances.get(canvasId).destroy();
      } catch (err) {
        console.warn(`[SMARTMOVE Charts] Failed to destroy chart "${canvasId}":`, err);
      }
      instances.delete(canvasId);
    }
  }

  function getContext(canvasId) {
    const el = document.getElementById(canvasId);
    if (!el) return null;
    if (typeof window.Chart === "undefined") {
      console.error(`[SMARTMOVE Charts] Chart.js library is not loaded; cannot render "${canvasId}".`);
      return null;
    }
    destroyChart(canvasId);
    return el.getContext("2d");
  }

  function createChart(canvasId, ctx, config) {
    try {
      const chart = new window.Chart(ctx, config);
      instances.set(canvasId, chart);
      return chart;
    } catch (err) {
      console.error(`[SMARTMOVE Charts] Error rendering chart "${canvasId}":`, err);
      return null;
    }
  }

  function makeVerticalGradient(ctx, topColor, bottomColor) {
    const gradient = ctx.createLinearGradient(0, 0, 0, 300);
    gradient.addColorStop(0, topColor);
    gradient.addColorStop(1, bottomColor);
    return gradient;
  }

  function baseFont() {
    return {
      family: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      size: 12,
    };
  }

  function defaultTooltip() {
    return {
      backgroundColor: "rgba(8, 14, 25, 0.94)",
      titleColor: "#F1F5F9",
      bodyColor: "#E2E8F0",
      borderColor: "rgba(0, 213, 216, 0.45)",
      borderWidth: 1,
      padding: 11,
      cornerRadius: 8,
      titleFont: { ...baseFont(), weight: "600" },
      bodyFont: {
        family: '"JetBrains Mono", ui-monospace, monospace',
        size: 11.5,
      },
    };
  }

  function legendStyle() {
    return {
      position: "top",
      align: "end",
      labels: {
        boxWidth: 11,
        boxHeight: 11,
        usePointStyle: true,
        pointStyle: "rectRounded",
        font: baseFont(),
        color: PALETTE.legend,
      },
    };
  }

  function animConfig() {
    return {
      duration: 650,
      easing: "easeOutQuart",
    };
  }

  function renderOverviewRouteChart(canvasId, routeSummaries) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const demandGrad = makeVerticalGradient(ctx, "#167DFF", "rgba(22, 125, 255, 0.48)");
    const servedGrad = makeVerticalGradient(ctx, "#00D5D8", "rgba(0, 213, 216, 0.5)");

    const chart = createChart(canvasId, ctx, {
      type: "bar",
      data: {
        labels: routeSummaries.map((r) => `Route ${r.route}`),
        datasets: [
          {
            label: "Expected Passengers",
            data: routeSummaries.map((r) =>
              r.activeHours > 0 ? toRoundOrNull(r.totalDemandAlloc) : null
            ),
            backgroundColor: demandGrad,
            borderColor: PALETTE.blue,
            borderWidth: 1,
            borderRadius: 5,
            maxBarThickness: 32,
          },
          {
            label: "Passengers Served",
            data: routeSummaries.map((r) =>
              r.activeHours > 0 ? toRoundOrNull(r.served) : null
            ),
            backgroundColor: servedGrad,
            borderColor: PALETTE.cyan,
            borderWidth: 1,
            borderRadius: 5,
            maxBarThickness: 32,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} pax`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    return chart;
  }

  function renderOverviewHourlyChart(canvasId, hourlySeries) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const areaGrad = makeVerticalGradient(ctx, "rgba(0, 213, 216, 0.34)", "rgba(0, 213, 216, 0.0)");

    const chart = createChart(canvasId, ctx, {
      type: "line",
      data: {
        labels: hourlySeries.map((h) => window.SMARTMOVE_API.formatHour(h.hour)),
        datasets: [
          {
            label: "Expected Passengers",
            data: hourlySeries.map((h) => toRoundOrNull(h.predictedRaw)),
            borderColor: PALETTE.cyan,
            backgroundColor: areaGrad,
            borderWidth: 2.5,
            fill: true,
            tension: 0.35,
            spanGaps: false,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            pointBackgroundColor: "#080E19",
            pointBorderColor: PALETTE.cyan,
            pointBorderWidth: 2,
          },
          {
            label: "Recommended Bus Capacity",
            data: hourlySeries.map((h) => toRoundOrNull(h.capacity)),
            borderColor: PALETTE.violet,
            borderDash: [5, 5],
            borderWidth: 2,
            fill: false,
            tension: 0.3,
            spanGaps: false,
            pointRadius: 2.5,
            pointBackgroundColor: PALETTE.violet,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                ctxItem.parsed.y === null || !Number.isFinite(ctxItem.parsed.y)
                  ? `${ctxItem.dataset.label}: No record in dataset`
                  : `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} pax`,
              afterBody: (items) => {
                if (
                  items.length >= 2 &&
                  Number.isFinite(items[0].parsed.y) &&
                  Number.isFinite(items[1].parsed.y)
                ) {
                  const gap = items[0].parsed.y - items[1].parsed.y;
                  if (gap > 0) {
                    return [`Gap: ${gap.toLocaleString()} passengers above current seats`];
                  }
                  return ["Current capacity covers expected demand"];
                }
                return [];
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick, maxRotation: 0 },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    return chart;
  }

  function renderStatusDoughnutChart(canvasId, statusCounts) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const labels = ["Over Capacity", "Near Capacity", "Within Capacity"];
    const values = [
      statusCounts.OVERCROWDED || 0,
      statusCounts.NEAR_CAPACITY || 0,
      statusCounts.NORMAL || 0,
    ];
    const colors = [PALETTE.red, PALETTE.amber, PALETTE.green];

    if ((statusCounts.UNKNOWN || 0) > 0) {
      labels.push("Not Evaluated");
      values.push(statusCounts.UNKNOWN);
      colors.push(PALETTE.grey);
    }

    const total = values.reduce((a, b) => a + b, 0);
    if (total === 0) {
      labels.length = 0;
      values.length = 0;
      colors.length = 0;
      labels.push("Data Unavailable");
      values.push(1);
      colors.push(PALETTE.grey);
    }

    const chart = createChart(canvasId, ctx, {
      type: "doughnut",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: colors,
            borderColor: "#142238",
            borderWidth: 3,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        cutout: "66%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              boxWidth: 11,
              boxHeight: 11,
              usePointStyle: true,
              padding: 14,
              font: baseFont(),
              color: PALETTE.legend,
            },
          },
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                total === 0
                  ? "No allocation records available"
                  : `${ctxItem.label}: ${ctxItem.parsed} route-hours`,
            },
          },
        },
      },
    });

    return chart;
  }

  function renderForecastChart(canvasId, hourlySeries, peakThreshold) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const validValues = hourlySeries
      .map((h) => h.predictedRaw)
      .filter((v) => v !== null && Number.isFinite(v));
    const maxDemand = Math.max(1, ...validValues);
    const cutoff = maxDemand * (peakThreshold / 100);

    const chart = new window.Chart(ctx, {
      type: "bar",
      data: {
        labels: hourlySeries.map((h) => window.SMARTMOVE_API.formatHour(h.hour)),
        datasets: [
          {
            label: "Expected Passengers",
            data: hourlySeries.map((h) =>
              h.predictedRaw === null ? null : Math.round(h.predictedRaw * 10) / 10
            ),
            backgroundColor: hourlySeries.map((h) =>
              h.predictedRaw !== null && h.predictedRaw >= cutoff && h.predictedRaw > 0
                ? "rgba(251, 191, 36, 0.85)"
                : "rgba(0, 213, 216, 0.72)"
            ),
            borderColor: hourlySeries.map((h) =>
              h.predictedRaw !== null && h.predictedRaw >= cutoff && h.predictedRaw > 0
                ? PALETTE.amber
                : PALETTE.cyan
            ),
            borderWidth: 1,
            borderRadius: 5,
            maxBarThickness: 36,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        plugins: {
          legend: { display: false },
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (context) => {
                const raw = hourlySeries[context.dataIndex];
                if (!raw || raw.hasRecord === false || raw.predictedRaw === null) {
                  return "No record in dataset for this hour";
                }
                return `Expected Passengers: ${Math.round(context.parsed.y).toLocaleString()}`;
              },
              afterLabel: (context) => {
                const raw = hourlySeries[context.dataIndex];
                if (!raw || raw.hasRecord === false || raw.predictedRaw === null) {
                  return "Missing route-hour record (not zero demand)";
                }
                return context.parsed.y >= cutoff && context.parsed.y > 0
                  ? `Peak hour (busy period — ≥ ${peakThreshold}% of max)`
                  : "Regular demand hour";
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick, maxRotation: 0 },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function renderRouteDetailHourlyChart(canvasId, hourlySeries24) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const areaGrad = makeVerticalGradient(
      ctx,
      "rgba(0, 213, 216, 0.34)",
      "rgba(0, 213, 216, 0.0)"
    );

    const chart = new window.Chart(ctx, {
      type: "line",
      data: {
        labels: hourlySeries24.map((h) => window.SMARTMOVE_API.formatHour(h.hour)),
        datasets: [
          {
            label: "Expected Passengers",
            data: hourlySeries24.map((h) =>
              h.hasRecord && h.predictedRaw !== null ? Math.round(h.predictedRaw) : null
            ),
            borderColor: PALETTE.cyan,
            backgroundColor: areaGrad,
            borderWidth: 2.5,
            fill: true,
            tension: 0.3,
            spanGaps: false,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            pointBackgroundColor: "#080E19",
            pointBorderColor: PALETTE.cyan,
            pointBorderWidth: 2,
          },
          {
            label: "Recommended Bus Capacity",
            data: hourlySeries24.map((h) =>
              h.hasRecord && h.capacity !== null ? Math.round(h.capacity) : null
            ),
            borderColor: PALETTE.violet,
            borderDash: [5, 5],
            borderWidth: 2,
            fill: false,
            tension: 0.25,
            spanGaps: false,
            pointRadius: 2.5,
            pointBackgroundColor: PALETTE.violet,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) => {
                const slot = hourlySeries24[ctxItem.dataIndex];
                if (!slot || !slot.hasRecord) {
                  return `${ctxItem.dataset.label}: No record in dataset`;
                }
                return `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} pax`;
              },
              afterBody: (items) => {
                if (!items.length) return [];
                const slot = hourlySeries24[items[0].dataIndex];
                if (!slot || !slot.hasRecord) {
                  return ["Missing route-hour combination (not treated as zero)"];
                }
                const gap = (slot.predictedAlloc || 0) - (slot.capacity || 0);
                if (gap > 0) {
                  return [
                    `Recommended buses: ${slot.allocatedBuses} · Shortfall: ${gap.toLocaleString()} pax`,
                  ];
                }
                return [
                  `Recommended buses: ${slot.allocatedBuses} · Fits within bus capacity`,
                ];
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick, maxRotation: 0 },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function renderRouteComparisonBar(canvasId, routeSummaries, metricKey) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const isLoad = metricKey === "avgLoadRatio";
    const isService = metricKey === "servicePercentage";
    const label = isLoad
      ? "Route Capacity Utilization (%)"
      : isService
      ? "Passengers Served (%)"
      : "Expected Passengers";

    const fillColor = isLoad
      ? "rgba(251, 191, 36, 0.78)"
      : isService
      ? "rgba(167, 139, 250, 0.78)"
      : "rgba(0, 213, 216, 0.75)";
    const borderColor = isLoad ? PALETTE.amber : isService ? PALETTE.violet : PALETTE.cyan;

    const chart = createChart(canvasId, ctx, {
      type: "bar",
      data: {
        labels: routeSummaries.map((r) => `Route ${r.route}`),
        datasets: [
          {
            label,
            data: routeSummaries.map((r) =>
              isLoad
                ? toRoundOrNull(
                    r.routeUtilizationRatio === null ? null : r.routeUtilizationRatio * 100
                  )
                : isService
                ? toFixedOrNull(r.servicePercentage, 1)
                : toRoundOrNull(r.totalDemandRaw)
            ),
            backgroundColor: fillColor,
            borderColor,
            borderWidth: 1,
            borderRadius: 5,
            maxBarThickness: 40,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        plugins: {
          legend: { display: false },
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (context) => {
                if (context.parsed.y === null) return "No capacity data available";
                if (isLoad) {
                  return `Capacity Utilization (Total Demand ÷ Total Capacity): ${Number(context.parsed.y).toLocaleString()}%`;
                }
                if (isService) {
                  return `Passengers Served: ${context.parsed.y}%`;
                }
                return `Expected Passengers: ${Number(context.parsed.y).toLocaleString()}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) =>
                isService || isLoad ? `${v}%` : Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    return chart;
  }

  function renderMultiRouteHourlyChart(canvasId, data, selectedRoutes) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const hours24 = data.allHours24 || data.hours;

    const datasets = selectedRoutes.map((route, idx) => {
      const lookup = new Map();
      data.predictions
        .filter((p) => p.route === route)
        .forEach((p) => lookup.set(p.hour, p.predictedPassengers));

      const color = PALETTE.routeColors[idx % PALETTE.routeColors.length];
      return {
        label: `Route ${route}`,
        data: hours24.map((h) => (lookup.has(h) ? Math.round(lookup.get(h)) : null)),
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2.3,
        tension: 0.34,
        spanGaps: false,
        pointRadius: 2.5,
        pointHoverRadius: 5.5,
      };
    });

    const chart = new window.Chart(ctx, {
      type: "line",
      data: {
        labels: hours24.map((h) => window.SMARTMOVE_API.formatHour(h)),
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                ctxItem.parsed.y === null
                  ? `${ctxItem.dataset.label}: No record in dataset`
                  : `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} expected pax`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick, maxRotation: 0 },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function renderStopTotalsChart(canvasId, stopTotals) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const horizGrad = ctx.createLinearGradient(0, 0, 520, 0);
    horizGrad.addColorStop(0, "rgba(22, 125, 255, 0.72)");
    horizGrad.addColorStop(1, "rgba(0, 213, 216, 0.92)");

    const chart = new window.Chart(ctx, {
      type: "bar",
      data: {
        labels: stopTotals.map((s) => s.name),
        datasets: [
          {
            label: "Estimated Daily Boardings (Illustrative Demo)",
            data: stopTotals.map((s) => s.total),
            backgroundColor: horizGrad,
            borderColor: PALETTE.cyan,
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: 22,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        plugins: {
          legend: { display: false },
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                `${Number(ctxItem.parsed.x).toLocaleString()} est. boardings (demo split)`,
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: { font: baseFont(), color: PALETTE.tick },
          },
          y: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.legend },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function renderServedVsUnmetChart(canvasId, rows, groupByHour) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    let labels = [];
    let served = [];
    let unmet = [];

    if (groupByHour) {
      const hourMap = new Map();
      rows.forEach((r) => {
        if (!hourMap.has(r.hour)) hourMap.set(r.hour, { served: 0, unmet: 0 });
        const item = hourMap.get(r.hour);
        item.served += r.servedPassengers;
        item.unmet += r.unmetPassengers;
      });
      const sortedHours = [...hourMap.keys()].sort((a, b) => a - b);
      labels = sortedHours.map((h) => window.SMARTMOVE_API.formatHour(h));
      served = sortedHours.map((h) => hourMap.get(h).served);
      unmet = sortedHours.map((h) => hourMap.get(h).unmet);
    } else {
      const routeMap = new Map();
      rows.forEach((r) => {
        if (!routeMap.has(r.route)) routeMap.set(r.route, { served: 0, unmet: 0 });
        const item = routeMap.get(r.route);
        item.served += r.servedPassengers;
        item.unmet += r.unmetPassengers;
      });
      const sortedRoutes = [...routeMap.keys()].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      );
      labels = sortedRoutes.map((rt) => `Route ${rt}`);
      served = sortedRoutes.map((rt) => routeMap.get(rt).served);
      unmet = sortedRoutes.map((rt) => routeMap.get(rt).unmet);
    }

    const chart = new window.Chart(ctx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Passengers Served",
            data: served,
            backgroundColor: "rgba(0, 213, 216, 0.85)",
            borderRadius: 3,
          },
          {
            label: "Passengers Not Accommodated",
            data: unmet,
            backgroundColor: PALETTE.redBar,
            borderRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animConfig(),
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} pax`,
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function renderSimulationServiceChart(canvasId, byRoute) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const chart = createChart(canvasId, ctx, {
      type: "bar",
      data: {
        labels: byRoute.map((r) => `Route ${r.route}`),
        datasets: [
          {
            label: "Current Recommended Plan (%)",
            data: byRoute.map((r) => toFixedOrNull(r.baseServicePct, 1)),
            backgroundColor: PALETTE.mutedBar,
            borderRadius: 4,
            maxBarThickness: 28,
          },
          {
            label: "Illustrative Scenario (%)",
            data: byRoute.map((r) => toFixedOrNull(r.simServicePct, 1)),
            backgroundColor: "rgba(0, 213, 216, 0.85)",
            borderColor: PALETTE.cyan,
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 360 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                `${ctxItem.dataset.label}: ${ctxItem.parsed.y}% served`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick },
          },
          y: {
            beginAtZero: true,
            max: 100,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });

    return chart;
  }

  function renderSimulationUnmetChart(canvasId, byHour) {
    const ctx = getContext(canvasId);
    if (!ctx) return;

    const areaGrad = makeVerticalGradient(ctx, "rgba(22, 125, 255, 0.28)", "rgba(22, 125, 255, 0.0)");

    const chart = new window.Chart(ctx, {
      type: "line",
      data: {
        labels: byHour.map((h) => window.SMARTMOVE_API.formatHour(h.hour)),
        datasets: [
          {
            label: "Current Plan — Not Accommodated",
            data: byHour.map((h) => h.baseUnmet),
            borderColor: PALETTE.red,
            backgroundColor: "transparent",
            borderDash: [5, 5],
            borderWidth: 2,
            tension: 0.34,
            pointRadius: 2.5,
          },
          {
            label: "Scenario — Not Accommodated",
            data: byHour.map((h) => h.simUnmet),
            borderColor: PALETTE.blue,
            backgroundColor: areaGrad,
            borderWidth: 2.5,
            fill: true,
            tension: 0.34,
            pointRadius: 3,
            pointBackgroundColor: "#080E19",
            pointBorderColor: PALETTE.cyan,
            pointBorderWidth: 1.8,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 360 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: legendStyle(),
          tooltip: {
            ...defaultTooltip(),
            callbacks: {
              label: (ctxItem) =>
                `${ctxItem.dataset.label}: ${Number(ctxItem.parsed.y).toLocaleString()} pax`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: baseFont(), color: PALETTE.tick, maxRotation: 0 },
          },
          y: {
            beginAtZero: true,
            grid: { color: PALETTE.grid },
            ticks: {
              font: baseFont(),
              color: PALETTE.tick,
              callback: (v) => Number(v).toLocaleString(),
            },
          },
        },
      },
    });

    instances.set(canvasId, chart);
  }

  function resizeAll() {
    instances.forEach((chart) => {
      try {
        chart.resize();
      } catch (_) {
        // Ignore hidden canvas resize errors
      }
    });
  }

  window.SMARTMOVE_CHARTS = {
    renderOverviewRouteChart,
    renderOverviewHourlyChart,
    renderStatusDoughnutChart,
    renderForecastChart,
    renderRouteDetailHourlyChart,
    renderRouteComparisonBar,
    renderMultiRouteHourlyChart,
    renderStopTotalsChart,
    renderServedVsUnmetChart,
    renderSimulationServiceChart,
    renderSimulationUnmetChart,
    resizeAll,
    destroyChart,
  };
})(window);
