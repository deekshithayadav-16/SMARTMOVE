/**
 * SMARTMOVE AI — Centralized Data Access Layer (api.js)
 *
 * Handles dashboard data retrieval, schema validation, data aggregation,
 * missing-record tracking, route lookup, and browser-side simulations.
 *
 * IMPORTANT:
 * - The Flask backend executes the Linear Regression prediction pipeline
 *   and Google OR-Tools bus allocation.
 * - The frontend retrieves real prediction and allocation results through
 *   the Flask API.
 * - CSV mode is retained as an alternative data-loading option.
 * - Missing route-hour combinations are tracked and NOT treated as zero demand.
 * - Stop-level splits and fleet planning scenarios are illustrative
 *   simulations, not official OR-Tools allocation outputs.
 */

(function (window) {
  "use strict";

  const CONFIG = {
    mode: "api", // "csv" | "fastapi"
    apiBaseUrl: "", // e.g. "http://localhost:8000" (not yet deployed)
    endpoints: {
      predictions: "",
      allocations: "",
      stops: "",
      simulate: "",
    },
    csvPaths: {
      predictions: [
        "./data/route_hour_predictions.csv",
        "/frontend/data/route_hour_predictions.csv",
        "../data/route_hour_predictions.csv",
      ],
      allocations: [
        "./data/allocation_results.csv",
        "/frontend/data/allocation_results.csv",
        "../outputs/allocation_results.csv",
      ],
    },
  };

  const REQUIRED_PRED_COLUMNS = [
    "route_short_name",
    "time_slot",
    "predicted_passengers",
  ];

  const REQUIRED_ALLOC_COLUMNS = [
    "route_short_name",
    "time_slot",
    "predicted_passengers",
    "allocated_buses",
    "bus_capacity",
    "allocated_capacity",
    "served_passengers",
    "unmet_passengers",
    "service_percentage",
    "load_ratio",
    "overcrowding_status",
  ];

  const ALL_HOURS_24 = Array.from({ length: 24 }, (_, i) => i);

  // Illustrative corridor stop templates used ONLY for the clearly labelled
  // Stop Analysis demo heatmap because stop-level CSV data was not supplied.
  const DEMO_STOP_TEMPLATES = [
    { name: "Central Depot Terminal", share: 0.16, peakBias: "am" },
    { name: "Civic Square Junction", share: 0.14, peakBias: "both" },
    { name: "Market Street Cross", share: 0.12, peakBias: "mid" },
    { name: "University Gate", share: 0.15, peakBias: "both" },
    { name: "Tech Park North", share: 0.18, peakBias: "pm" },
    { name: "Metro Interchange", share: 0.13, peakBias: "both" },
    { name: "Hospital Avenue", share: 0.07, peakBias: "mid" },
    { name: "Eastside Turnaround", share: 0.05, peakBias: "am" },
  ];

  let cachedDataPromise = null;
  let cachedDataValue = null;

  /**
   * Minimal RFC-style CSV parser returning headers and row objects.
   * Handles CRLF/LF line endings, BOM, and quoted cells.
   */
  function parseCsvWithHeaders(text) {
    const clean = text.replace(/^\uFEFF/, "").trim();
    if (!clean) return { headers: [], rows: [] };

    const lines = clean.split(/\r?\n/);
    if (lines.length < 1) return { headers: [], rows: [] };

    const headers = splitCsvLine(lines[0]).map((h) => h.trim());
    const rows = [];

    for (let i = 1; i < lines.length; i++) {
      const rawLine = lines[i].trim();
      if (!rawLine) continue;
      const values = splitCsvLine(rawLine);
      const record = {};
      headers.forEach((header, idx) => {
        record[header] = values[idx] !== undefined ? values[idx].trim() : "";
      });
      rows.push(record);
    }

    return { headers, rows };
  }

  function splitCsvLine(line) {
    const result = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    result.push(current);
    return result;
  }

  function validateColumns(headers, requiredColumns, label) {
    const headerSet = new Set(headers);
    const missing = requiredColumns.filter((col) => !headerSet.has(col));
    if (missing.length > 0) {
      throw new Error(
        `${label} is missing required column(s): ${missing.join(", ")}.`
      );
    }
  }

  async function fetchFirstAvailableCsv(paths, requiredColumns, label) {
    const errors = [];
    for (const url of paths) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) {
          errors.push(`${url} (HTTP ${res.status})`);
          continue;
        }
        const text = await res.text();
        // Guard against SPA HTML fallback being returned with HTTP 200
        if (/^\s*<!doctype html/i.test(text) || /^\s*<html/i.test(text)) {
          errors.push(`${url} (received HTML instead of CSV)`);
          continue;
        }
        const { headers, rows } = parseCsvWithHeaders(text);
        if (rows.length === 0) {
          errors.push(`${url} (empty CSV file)`);
          continue;
        }
        validateColumns(headers, requiredColumns, label);
        return { rows, headers, url };
      } catch (err) {
        errors.push(`${url} (${err.message})`);
      }
    }
    throw new Error(
      `Unable to load ${label}. Checked: ${errors.join("; ")}. Verify the CSV file is present and served over HTTP.`
    );
  }

  function parseStrictFinite(val) {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }

  function normalizePredictionRow(row) {
    const route = String(row.route_short_name || "").trim();
    const hour = parseStrictFinite(row.time_slot);
    const predicted = parseStrictFinite(row.predicted_passengers);
    if (!route || hour === null || hour < 0 || hour > 23 || predicted === null) {
      return null;
    }
    return {
      route,
      hour,
      predictedPassengers: predicted,
    };
  }

  function normalizeAllocationRow(row) {
    const route = String(row.route_short_name || "").trim();
    const hour = parseStrictFinite(row.time_slot);
    const predicted = parseStrictFinite(row.predicted_passengers);
    const allocatedBuses = parseStrictFinite(row.allocated_buses);
    const busCapacity = parseStrictFinite(row.bus_capacity);
    if (
      !route ||
      hour === null ||
      hour < 0 ||
      hour > 23 ||
      predicted === null ||
      allocatedBuses === null ||
      busCapacity === null
    ) {
      return null;
    }

    const allocatedCapacityRaw = parseStrictFinite(row.allocated_capacity);
    const allocatedCapacity =
      allocatedCapacityRaw !== null ? allocatedCapacityRaw : allocatedBuses * busCapacity;
    const servedRaw = parseStrictFinite(row.served_passengers);
    const served = servedRaw !== null ? servedRaw : Math.min(predicted, allocatedCapacity);
    const unmetRaw = parseStrictFinite(row.unmet_passengers);
    const unmet = unmetRaw !== null ? unmetRaw : Math.max(0, predicted - served);

    const svcRaw = parseStrictFinite(row.service_percentage);
    const servicePercentage =
      svcRaw !== null ? svcRaw : predicted > 0 ? (served / predicted) * 100 : 100;

    const loadRaw = parseStrictFinite(row.load_ratio);
    const loadRatio =
      loadRaw !== null
        ? loadRaw
        : allocatedCapacity > 0
        ? predicted / allocatedCapacity
        : predicted > 0
        ? null
        : 0;

    const scheduledRaw = parseStrictFinite(row.scheduled_buses_required);
    const tripsPerBusRaw = parseStrictFinite(row.trips_per_bus);

    const rawStatus = String(row.overcrowding_status || "")
      .trim()
      .toUpperCase();
    let overcrowdingStatus = "UNKNOWN";
    if (["NORMAL", "NEAR_CAPACITY", "OVERCROWDED"].includes(rawStatus)) {
      overcrowdingStatus = rawStatus;
    } else if (loadRatio !== null && Number.isFinite(loadRatio)) {
      if (loadRatio > 1.0) overcrowdingStatus = "OVERCROWDED";
      else if (loadRatio >= 0.8) overcrowdingStatus = "NEAR_CAPACITY";
      else overcrowdingStatus = "NORMAL";
    } else if (predicted > 0 && allocatedCapacity === 0) {
      overcrowdingStatus = "OVERCROWDED";
    }

    return {
      route,
      hour,
      predictedPassengers: predicted,
      allocatedBuses,
      busCapacity,
      allocatedCapacity,
      servedPassengers: served,
      unmetPassengers: unmet,
      servicePercentage,
      loadRatio,
      overcrowdingStatus,
      scheduledBusesRequired: scheduledRaw !== null ? scheduledRaw : null,
      tripsPerBus: tripsPerBusRaw !== null ? tripsPerBusRaw : null,
    };
  }

  /**
   * Sort routes naturally (1, 3, 5K, 10H, 20P, 25S, 26M, 219I, 272G).
   */
  function sortRouteNames(names) {
    return [...names].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
    );
  }

  /**
   * Loads and caches all dashboard datasets from the single shared source.
   */
  async function loadAllData(forceRefresh) {
    if (!forceRefresh && cachedDataValue) {
      return cachedDataValue;
    }
    if (!forceRefresh && cachedDataPromise) {
      return cachedDataPromise;
    }

    cachedDataPromise = (async () => {
      let predSettled;
let allocSettled;

if (CONFIG.mode === "api") {
  try {
    const response = await fetch(
      `${CONFIG.apiBaseUrl}/api/dashboard/data`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Dashboard API request failed.");
    }

    if (
      !Array.isArray(result.predictions) ||
      !Array.isArray(result.allocations)
    ) {
      throw new Error("Invalid prediction or allocation data received.");
    }

    predSettled = {
      status: "fulfilled",
      value: {
        rows: result.predictions,
        headers: Object.keys(result.predictions[0] || {}),
        url: "Flask API",
      },
    };

    allocSettled = {
      status: "fulfilled",
      value: {
        rows: result.allocations,
        headers: Object.keys(result.allocations[0] || {}),
        url: "Flask API",
      },
    };

  } catch (error) {
    predSettled = { status: "rejected", reason: error };
    allocSettled = { status: "rejected", reason: error };
  }

} else {
  [predSettled, allocSettled] = await Promise.allSettled([
    fetchFirstAvailableCsv(
      CONFIG.csvPaths.predictions,
      REQUIRED_PRED_COLUMNS,
      "Demand Forecast CSV (route_hour_predictions.csv)"
    ),
    fetchFirstAvailableCsv(
      CONFIG.csvPaths.allocations,
      REQUIRED_ALLOC_COLUMNS,
      "Bus Allocation CSV (allocation_results.csv)"
    ),
  ]);
}
      let predictions = [];
      let skippedPredRows = 0;
      let predUrl = null;
      let predError = null;
      let predOk = false;

      if (predSettled.status === "fulfilled") {
        const normalizedPreds = predSettled.value.rows.map(normalizePredictionRow);
        skippedPredRows = normalizedPreds.filter((r) => r === null).length;
        predictions = normalizedPreds.filter((r) => r !== null);
        predUrl = predSettled.value.url;
        if (predictions.length > 0) {
          predOk = true;
          if (skippedPredRows > 0) {
            console.warn(
              `[SMARTMOVE API] Skipped ${skippedPredRows} malformed row(s) in ${predUrl}.`
            );
          }
        } else {
          predError =
            "No valid prediction records were found after parsing route_hour_predictions.csv.";
          console.error("[SMARTMOVE API]", predError);
        }
      } else {
        predError = predSettled.reason?.message || String(predSettled.reason);
        console.error("[SMARTMOVE API] Predictions CSV load failed:", predError);
      }

      let allocations = [];
      let skippedAllocRows = 0;
      let allocUrl = null;
      let allocError = null;
      let allocOk = false;

      if (allocSettled.status === "fulfilled") {
        const normalizedAllocs = allocSettled.value.rows.map(normalizeAllocationRow);
        skippedAllocRows = normalizedAllocs.filter((r) => r === null).length;
        allocations = normalizedAllocs.filter((r) => r !== null);
        allocUrl = allocSettled.value.url;
        if (allocations.length > 0) {
          allocOk = true;
          if (skippedAllocRows > 0) {
            console.warn(
              `[SMARTMOVE API] Skipped ${skippedAllocRows} malformed row(s) in ${allocUrl}.`
            );
          }
        } else {
          allocError =
            "No valid allocation records were found after parsing allocation_results.csv.";
          console.error("[SMARTMOVE API]", allocError);
        }
      } else {
        allocError = allocSettled.reason?.message || String(allocSettled.reason);
        console.error("[SMARTMOVE API] Allocations CSV load failed:", allocError);
      }

      if (!predOk && !allocOk) {
        throw new Error(
          `Neither dataset could be loaded. Forecast: ${predError} | Allocation: ${allocError}`
        );
      }

      const routeSet = new Set();
      predictions.forEach((p) => routeSet.add(p.route));
      allocations.forEach((a) => routeSet.add(a.route));
      const routes = sortRouteNames(routeSet);

      const hourSet = new Set();
      predictions.forEach((p) => hourSet.add(p.hour));
      allocations.forEach((a) => hourSet.add(a.hour));
      const hours = [...hourSet].sort((a, b) => a - b);

      // Build missing route-hour inventory against the full 24-hour grid
      const allocKeySet = new Set(allocations.map((a) => `${a.route}|${a.hour}`));
      const predKeySet = new Set(predictions.map((p) => `${p.route}|${p.hour}`));
      const missingByRoute = {};
      let missingCombinationCount = 0;

      routes.forEach((rt) => {
        const missingHours = [];
        ALL_HOURS_24.forEach((h) => {
          if (!allocKeySet.has(`${rt}|${h}`) && !predKeySet.has(`${rt}|${h}`)) {
            missingHours.push(h);
            missingCombinationCount += 1;
          }
        });
        missingByRoute[rt] = missingHours;
      });

      const dataset = {
        predictions,
        allocations,
        routes,
        hours,
        allHours24: ALL_HOURS_24,
        missingByRoute,
        meta: {
          sourceType: CONFIG.mode === "api" ? "api" : "csv",
          sourceLabel: CONFIG.mode === "api" ? "Live Flask API Data" : "Supplied CSV Data",
          predictionsFile: predUrl,
          allocationsFile: allocUrl,
          recordCount: allocOk ? allocations.length : predictions.length,
          expectedGridCount: routes.length * 24,
          missingCombinationCount,
          skippedPredRows,
          skippedAllocRows,
          datasetStatus: {
            predictions: {
              ok: predOk,
              error: predError,
              url: predUrl,
              count: predictions.length,
              skipped: skippedPredRows,
            },
            allocations: {
              ok: allocOk,
              error: allocError,
              url: allocUrl,
              count: allocations.length,
              skipped: skippedAllocRows,
            },
          },
        },
      };

      cachedDataValue = dataset;
      return dataset;
    })();

    try {
      return await cachedDataPromise;
    } catch (err) {
      cachedDataPromise = null;
      throw err;
    }
  }

  /**
   * Robust route lookup supporting bare IDs ("219I", "10h") and prefixes
   * ("Route 219I", "R219I"). Returns canonical route ID or null.
   */
  function findRoute(data, rawInput) {
    if (!data || !rawInput) return null;
    const cleaned = String(rawInput)
      .trim()
      .replace(/^route\s+/i, "")
      .replace(/^r(?=\d)/i, "")
      .trim()
      .toLowerCase();
    if (!cleaned) return null;
    return data.routes.find((r) => r.toLowerCase() === cleaned) || null;
  }

  /**
   * Computes network-wide KPI metrics using correct denominators.
   */
  function getOverviewSummary(data) {
    const hasPredictions = data.predictions.length > 0;
    const hasAllocations = data.allocations.length > 0;
    const totalRoutes = data.routes.length;
    const totalPredictedRaw = hasPredictions
      ? data.predictions.reduce((sum, row) => sum + row.predictedPassengers, 0)
      : null;

    let totalPredictedAlloc = 0;
    let totalAllocatedBuses = 0;
    let totalAllocatedCapacity = 0;
    let totalServed = 0;
    let totalUnmet = 0;
    let totalScheduledRequired = 0;
    let hasScheduledData = false;
    let baselineBusCapacity = 50;
    const statusCounts = {
      NORMAL: 0,
      NEAR_CAPACITY: 0,
      OVERCROWDED: 0,
      UNKNOWN: 0,
    };

    data.allocations.forEach((row) => {
      totalPredictedAlloc += row.predictedPassengers;
      totalAllocatedBuses += row.allocatedBuses;
      totalAllocatedCapacity += row.allocatedCapacity;
      totalServed += row.servedPassengers;
      totalUnmet += row.unmetPassengers;
      if (row.scheduledBusesRequired !== null) {
        totalScheduledRequired += row.scheduledBusesRequired;
        hasScheduledData = true;
      }
      baselineBusCapacity = row.busCapacity || baselineBusCapacity;
      if (statusCounts[row.overcrowdingStatus] !== undefined) {
        statusCounts[row.overcrowdingStatus]++;
      } else {
        statusCounts.UNKNOWN++;
      }
    });

    const busesByHour = new Map();
    data.allocations.forEach((row) => {
      busesByHour.set(
        row.hour,
        (busesByHour.get(row.hour) || 0) + row.allocatedBuses
      );
    });
    const maxHourlyFleet =
      hasAllocations && busesByHour.size > 0
        ? Math.max(0, ...busesByHour.values())
        : null;
    const avgHourlyFleet =
      hasAllocations && busesByHour.size > 0
        ? [...busesByHour.values()].reduce((a, b) => a + b, 0) / busesByHour.size
        : null;

    // Correct denominators (null when allocation dataset is missing — never 0):
    const servicePercentage =
      hasAllocations && totalPredictedAlloc > 0
        ? (totalServed / totalPredictedAlloc) * 100
        : null;
    const networkUtilizationRatio =
      hasAllocations && totalAllocatedCapacity > 0
        ? totalPredictedAlloc / totalAllocatedCapacity
        : null;

    return {
      hasPredictions,
      hasAllocations,
      totalRoutes,
      totalRecords: data.allocations.length,
      expectedGridCount: data.meta.expectedGridCount,
      missingCombinationCount: data.meta.missingCombinationCount,
      totalPredictedRaw,
      totalPredictedAlloc: hasAllocations ? totalPredictedAlloc : null,
      totalAllocatedBuses: hasAllocations ? totalAllocatedBuses : null,
      totalAllocatedCapacity: hasAllocations ? totalAllocatedCapacity : null,
      totalServed: hasAllocations ? totalServed : null,
      totalUnmet: hasAllocations ? totalUnmet : null,
      totalScheduledRequired: hasScheduledData ? totalScheduledRequired : null,
      baselineBusCapacity,
      maxHourlyFleet,
      avgHourlyFleet,
      servicePercentage,
      networkUtilizationRatio,
      statusCounts,
    };
  }

  /**
   * Computes per-route summaries using correct route-level denominators:
   * - servicePercentage = totalServed / totalDemandAlloc * 100
   * - routeUtilizationRatio = totalDemandAlloc / totalCapacity (NOT avg of hourly ratios!)
   * - maxLoadRatio = highest individual hourly load_ratio recorded on the route
   * - missingHours = hours 0..23 absent from the CSV (NOT treated as zero demand)
   */
  function getRouteSummaries(data) {
    const map = new Map();

    data.routes.forEach((route) => {
      map.set(route, {
        route,
        activeHours: 0,
        missingHours: data.missingByRoute[route] || [],
        totalDemandRaw: 0,
        totalDemandAlloc: 0,
        peakHour: null,
        peakDemand: -Infinity,
        lowestActiveHour: null,
        lowestActiveDemand: Infinity,
        allocatedBuses: 0,
        scheduledRequired: 0,
        hasScheduledData: false,
        served: 0,
        unmet: 0,
        capacity: 0,
        overcrowdedSlots: 0,
        nearCapacitySlots: 0,
        normalSlots: 0,
        maxLoadRatio: 0,
        maxLoadHour: null,
      });
    });

    data.predictions.forEach((row) => {
      const entry = map.get(row.route);
      if (!entry) return;
      entry.totalDemandRaw += row.predictedPassengers;
      if (row.predictedPassengers > entry.peakDemand) {
        entry.peakDemand = row.predictedPassengers;
        entry.peakHour = row.hour;
      }
      if (row.predictedPassengers > 0 && row.predictedPassengers < entry.lowestActiveDemand) {
        entry.lowestActiveDemand = row.predictedPassengers;
        entry.lowestActiveHour = row.hour;
      }
    });

    data.allocations.forEach((row) => {
      const entry = map.get(row.route);
      if (!entry) return;
      entry.activeHours += 1;
      entry.totalDemandAlloc += row.predictedPassengers;
      entry.allocatedBuses += row.allocatedBuses;
      if (row.scheduledBusesRequired !== null) {
        entry.scheduledRequired += row.scheduledBusesRequired;
        entry.hasScheduledData = true;
      }
      entry.served += row.servedPassengers;
      entry.unmet += row.unmetPassengers;
      entry.capacity += row.allocatedCapacity;
      if (row.loadRatio !== null && row.loadRatio > entry.maxLoadRatio) {
        entry.maxLoadRatio = row.loadRatio;
        entry.maxLoadHour = row.hour;
      }
      if (row.overcrowdingStatus === "OVERCROWDED") entry.overcrowdedSlots += 1;
      else if (row.overcrowdingStatus === "NEAR_CAPACITY") entry.nearCapacitySlots += 1;
      else entry.normalSlots += 1;
    });

    return [...map.values()].map((item) => {
      const routeUtilizationRatio =
        item.capacity > 0
          ? item.totalDemandAlloc / item.capacity
          : item.totalDemandAlloc > 0
          ? null
          : 0;
      const servicePercentage =
        item.totalDemandAlloc > 0 ? (item.served / item.totalDemandAlloc) * 100 : null;

      return {
        ...item,
        peakDemand: item.peakDemand === -Infinity ? null : item.peakDemand,
        lowestActiveDemand:
          item.lowestActiveDemand === Infinity ? null : item.lowestActiveDemand,
        scheduledRequired: item.hasScheduledData ? item.scheduledRequired : null,
        avgHourlyDemand:
          item.activeHours > 0 ? item.totalDemandRaw / item.activeHours : null,
        routeUtilizationRatio,
        // Keep alias for compatibility with existing sorting keys
        avgLoadRatio: routeUtilizationRatio !== null ? routeUtilizationRatio : 0,
        servicePercentage,
      };
    });
  }

  /**
   * Returns a complete 24-hour series (0–23) for all routes or a single route.
   * Missing hours have `hasRecord: false` and `null` metrics so they are
   * never misread as zero passenger demand.
   */
  function getHourlySeries24(data, routeFilter) {
    const isSingle = Boolean(routeFilter && routeFilter !== "ALL");
    const byHour = new Map();

    ALL_HOURS_24.forEach((h) => {
      byHour.set(h, {
        hour: h,
        hasRecord: false,
        recordCount: 0,
        predictedRaw: 0,
        predictedAlloc: 0,
        served: 0,
        unmet: 0,
        allocatedBuses: 0,
        capacity: 0,
        scheduledRequired: 0,
      });
    });

    data.predictions.forEach((row) => {
      if (isSingle && row.route !== routeFilter) return;
      const bucket = byHour.get(row.hour);
      if (!bucket) return;
      bucket.hasRecord = true;
      bucket.recordCount += 1;
      bucket.predictedRaw += row.predictedPassengers;
    });

    data.allocations.forEach((row) => {
      if (isSingle && row.route !== routeFilter) return;
      const bucket = byHour.get(row.hour);
      if (!bucket) return;
      bucket.hasRecord = true;
      bucket.predictedAlloc += row.predictedPassengers;
      bucket.served += row.servedPassengers;
      bucket.unmet += row.unmetPassengers;
      bucket.allocatedBuses += row.allocatedBuses;
      bucket.capacity += row.allocatedCapacity;
      if (row.scheduledBusesRequired !== null) {
        bucket.scheduledRequired += row.scheduledBusesRequired;
      }
    });

    return ALL_HOURS_24.map((h) => {
      const b = byHour.get(h);
      if (!b.hasRecord) {
        return {
          hour: h,
          hasRecord: false,
          hasPrediction: false,
          hasAllocation: false,
          recordCount: 0,
          predictedRaw: null,
          predictedAlloc: null,
          served: null,
          unmet: null,
          allocatedBuses: null,
          capacity: null,
          scheduledRequired: null,
          utilizationRatio: null,
        };
      }
      const hasPrediction = b.recordCount > 0;
      const hasAllocation = data.allocations.some(
        (r) => r.hour === h && (!isSingle || r.route === routeFilter)
      );
      return {
        ...b,
        hasPrediction,
        hasAllocation,
        predictedRaw: hasPrediction ? b.predictedRaw : null,
        predictedAlloc: hasAllocation ? b.predictedAlloc : null,
        served: hasAllocation ? b.served : null,
        unmet: hasAllocation ? b.unmet : null,
        allocatedBuses: hasAllocation ? b.allocatedBuses : null,
        capacity: hasAllocation ? b.capacity : null,
        utilizationRatio: !hasAllocation
          ? null
          : b.capacity > 0
          ? b.predictedAlloc / b.capacity
          : b.predictedAlloc > 0
          ? null
          : 0,
      };
    });
  }

  /**
   * Returns only recorded hours (compat helper used across charts).
   */
  function getHourlySeries(data, routeFilter) {
    return getHourlySeries24(data, routeFilter).filter((h) => h.hasRecord);
  }

  /**
   * Builds an illustrative stop-by-hour demand matrix scaled to the selected
   * route's REAL hourly predictions. Explicitly marked as DEMO SAMPLE DATA.
   */
  function getDemoStopAnalysis(data, routeName) {
    const targetRoute = routeName || data.routes[0];
    const routePreds = data.predictions
      .filter((p) => p.route === targetRoute)
      .sort((a, b) => a.hour - b.hour);

    const hours = routePreds.map((p) => p.hour);
    const seedOffset = targetRoute
      .split("")
      .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);

    const stops = DEMO_STOP_TEMPLATES.map((tpl, idx) => {
      const displayName = `R${targetRoute} · ${tpl.name}`;
      const hourlyValues = routePreds.map((p) => {
        let bias = 1;
        if (tpl.peakBias === "am" && p.hour >= 6 && p.hour <= 10) bias = 1.28;
        else if (tpl.peakBias === "pm" && p.hour >= 16 && p.hour <= 20) bias = 1.3;
        else if (tpl.peakBias === "mid" && p.hour >= 11 && p.hour <= 15) bias = 1.2;
        else if (
          tpl.peakBias === "both" &&
          ((p.hour >= 7 && p.hour <= 9) || (p.hour >= 17 && p.hour <= 19))
        ) {
          bias = 1.22;
        }
        const jitter = 0.92 + (((seedOffset + idx * 17 + p.hour * 13) % 16) / 100);
        return { hour: p.hour, weight: tpl.share * bias * jitter };
      });
      return {
        name: displayName,
        shortName: tpl.name,
        hourlyValues,
      };
    });

    hours.forEach((hour, hIdx) => {
      const realTotal = Math.round(routePreds[hIdx].predictedPassengers);
      const weightSum = stops.reduce(
        (sum, s) => sum + s.hourlyValues[hIdx].weight,
        0
      );
      let assigned = 0;

      stops.forEach((stop, sIdx) => {
        let value = 0;
        if (realTotal > 0 && weightSum > 0) {
          if (sIdx === stops.length - 1) {
            value = Math.max(0, realTotal - assigned);
          } else {
            value = Math.round(
              (stop.hourlyValues[hIdx].weight / weightSum) * realTotal
            );
            assigned += value;
          }
        }
        stop.hourlyValues[hIdx] = {
          hour,
          passengers: value,
          sharePct: realTotal > 0 ? (value / realTotal) * 100 : 0,
        };
      });
    });

    const stopTotals = stops
      .map((s) => ({
        name: s.shortName,
        fullName: s.name,
        total: s.hourlyValues.reduce((sum, cell) => sum + cell.passengers, 0),
        peak: Math.max(0, ...s.hourlyValues.map((c) => c.passengers)),
      }))
      .sort((a, b) => b.total - a.total);

    const maxCell = Math.max(
      1,
      ...stops.flatMap((s) => s.hourlyValues.map((c) => c.passengers))
    );

    return {
      isDemoSample: true,
      route: targetRoute,
      hours,
      stops,
      stopTotals,
      maxCell,
    };
  }

  /**
   * Browser-side Fleet Planning Scenario simulation (illustrative only —
   * NOT an official Google OR-Tools solver run).
   * Uses exact aggregate denominators for utilization and service coverage.
   */
  function runDemoSimulation(data, options) {
    const overview = getOverviewSummary(data);
    const fleetPerHour = Math.max(
      1,
      Math.round(Number(options.fleetPerHour) || overview.maxHourlyFleet || 20)
    );
    const busCapacity = Math.max(
      10,
      Math.round(Number(options.busCapacity) || overview.baselineBusCapacity || 50)
    );
    const strategy = options.strategy === "equal" ? "equal" : "proportional";
    const routeFilter = options.routeFilter || "ALL";

    const byHour = new Map();
    data.allocations.forEach((row) => {
      if (!byHour.has(row.hour)) byHour.set(row.hour, []);
      byHour.get(row.hour).push(row);
    });

    const simulatedRows = [];

    byHour.forEach((rowsInHour) => {
      const n = rowsInHour.length;
      const totalDemand = rowsInHour.reduce(
        (sum, r) => sum + r.predictedPassengers,
        0
      );
      const busAllocMap = new Map();

      if (strategy === "equal") {
        const base = Math.floor(fleetPerHour / n);
        let remainder = fleetPerHour % n;
        const ordered = [...rowsInHour].sort(
          (a, b) => b.predictedPassengers - a.predictedPassengers
        );
        ordered.forEach((r) => {
          busAllocMap.set(r.route, base + (remainder > 0 ? 1 : 0));
          if (remainder > 0) remainder--;
        });
      } else {
        if (totalDemand <= 0) {
          rowsInHour.forEach((r) => busAllocMap.set(r.route, 0));
        } else {
          const quotas = rowsInHour.map((r) => {
            const exact = (r.predictedPassengers / totalDemand) * fleetPerHour;
            const floored = Math.floor(exact);
            return {
              route: r.route,
              floored,
              remainder: exact - floored,
            };
          });
          let remaining =
            fleetPerHour - quotas.reduce((sum, q) => sum + q.floored, 0);
          quotas.sort((a, b) => b.remainder - a.remainder);
          quotas.forEach((q) => {
            const extra = remaining > 0 ? 1 : 0;
            if (remaining > 0) remaining--;
            busAllocMap.set(q.route, q.floored + extra);
          });
        }
      }

      rowsInHour.forEach((row) => {
        const simBuses = busAllocMap.get(row.route) || 0;
        const simCapacity = simBuses * busCapacity;
        const simServed = Math.min(row.predictedPassengers, simCapacity);
        const simUnmet = Math.max(0, row.predictedPassengers - simServed);
        const simServicePct =
          row.predictedPassengers > 0
            ? (simServed / row.predictedPassengers) * 100
            : 100;
        const simLoadRatio =
          simCapacity > 0
            ? row.predictedPassengers / simCapacity
            : row.predictedPassengers > 0
            ? null
            : 0;

        let simStatus = "NORMAL";
        if (simLoadRatio === null || simLoadRatio > 1.0) simStatus = "OVERCROWDED";
        else if (simLoadRatio >= 0.8) simStatus = "NEAR_CAPACITY";

        simulatedRows.push({
          ...row,
          simBuses,
          simBusCapacity: busCapacity,
          simCapacity,
          simServed,
          simUnmet,
          simServicePct,
          simLoadRatio,
          simStatus,
        });
      });
    });

    const filtered = simulatedRows.filter(
      (r) => routeFilter === "ALL" || r.route === routeFilter
    );

    const agg = (rows, prefix) => {
      const demand = rows.reduce((s, r) => s + r.predictedPassengers, 0);
      const served = rows.reduce(
        (s, r) => s + (prefix === "sim" ? r.simServed : r.servedPassengers),
        0
      );
      const unmet = rows.reduce(
        (s, r) => s + (prefix === "sim" ? r.simUnmet : r.unmetPassengers),
        0
      );
      const buses = rows.reduce(
        (s, r) => s + (prefix === "sim" ? r.simBuses : r.allocatedBuses),
        0
      );
      const capacity = rows.reduce(
        (s, r) => s + (prefix === "sim" ? r.simCapacity : r.allocatedCapacity),
        0
      );
      const overcrowded = rows.filter(
        (r) =>
          (prefix === "sim" ? r.simStatus : r.overcrowdingStatus) ===
          "OVERCROWDED"
      ).length;

      // Correct aggregate denominator: total demand / total capacity
      const utilizationRatio =
        capacity > 0 ? demand / capacity : demand > 0 ? null : 0;

      return {
        demand,
        served,
        unmet,
        buses,
        capacity,
        overcrowded,
        servicePct: demand > 0 ? (served / demand) * 100 : 100,
        utilizationRatio,
        loadRatioAvg: utilizationRatio,
      };
    };

    const routeMap = new Map();
    filtered.forEach((r) => {
      if (!routeMap.has(r.route)) {
        routeMap.set(r.route, {
          route: r.route,
          demand: 0,
          baseServed: 0,
          simServed: 0,
          baseUnmet: 0,
          simUnmet: 0,
        });
      }
      const item = routeMap.get(r.route);
      item.demand += r.predictedPassengers;
      item.baseServed += r.servedPassengers;
      item.simServed += r.simServed;
      item.baseUnmet += r.unmetPassengers;
      item.simUnmet += r.simUnmet;
    });

    const byRoute = sortRouteNames(routeMap.keys()).map((rt) => {
      const i = routeMap.get(rt);
      return {
        ...i,
        baseServicePct: i.demand > 0 ? (i.baseServed / i.demand) * 100 : 100,
        simServicePct: i.demand > 0 ? (i.simServed / i.demand) * 100 : 100,
      };
    });

    const hourMap = new Map();
    filtered.forEach((r) => {
      if (!hourMap.has(r.hour)) {
        hourMap.set(r.hour, { hour: r.hour, baseUnmet: 0, simUnmet: 0 });
      }
      const h = hourMap.get(r.hour);
      h.baseUnmet += r.unmetPassengers;
      h.simUnmet += r.simUnmet;
    });

    const hourlyComparison = [...hourMap.values()].sort(
      (a, b) => a.hour - b.hour
    );

    const baseline = agg(filtered, "base");
    const simulated = agg(filtered, "sim");

    return {
      isDemoSimulation: true,
      params: {
        fleetPerHour,
        busCapacity,
        strategy,
        routeFilter,
        currentFleetPeak: overview.maxHourlyFleet,
        currentBusCapacity: overview.baselineBusCapacity,
      },
      baseline,
      simulated,
      coverageChangePct: simulated.servicePct - baseline.servicePct,
      byRoute,
      byHour: hourlyComparison,
      rows: filtered.sort((a, b) =>
        a.route === b.route
          ? a.hour - b.hour
          : a.route.localeCompare(b.route, undefined, { numeric: true })
      ),
    };
  }

  function exportRowsToCsv(headers, rows, filename) {
    const escapeCell = (val) => {
      const str = String(val ?? "");
      if (str.includes(",") || str.includes('"') || str.includes("\n")) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csv = [
      headers.map(escapeCell).join(","),
      ...rows.map((r) => r.map(escapeCell).join(",")),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function formatHour(hour) {
    const h = Number(hour);
    if (!Number.isFinite(h)) return "--";
    return `${String(h).padStart(2, "0")}:00`;
  }

  function formatNumber(val, decimals) {
    if (val === null || val === undefined) return "--";
    const n = Number(val);
    if (!Number.isFinite(n)) return "--";
    return n.toLocaleString(undefined, {
      minimumFractionDigits: decimals || 0,
      maximumFractionDigits: decimals || 0,
    });
  }

  window.SMARTMOVE_API = {
    config: CONFIG,
    loadAllData,
    findRoute,
    getOverviewSummary,
    getRouteSummaries,
    getHourlySeries,
    getHourlySeries24,
    getDemoStopAnalysis,
    runDemoSimulation,
    exportRowsToCsv,
    formatHour,
    formatNumber,
  };
})(window);
