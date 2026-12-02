import React, { useMemo, useState } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Legend,
  Tooltip,
} from "chart.js";
import { AlertCircle, Download, Sprout } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";
import {
  computeRawSeriesStats,
  buildSeparateVisualSmoothedValues,
  interpolateNulls,
  computeDerivatives,
} from "../../utils/timeseriesUtils";
import { formatMetricValue } from "./demoUtils";

ChartJS.register(LineElement, PointElement, CategoryScale, LinearScale, Legend, Tooltip);

export default function DemoTimeseries({
  activePond,
  timeseries,
  loadingSeries,
  backendError,
  onExportPhenology,
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [activeIndices, setActiveIndices] = useState({
    NDVI: true,
    NDWI: false,
    NSMI: false,
  });
  const [selectedDerivatives, setSelectedDerivatives] = useState({
    raw: true,
    smoothed: false,
    d1: false,
    d2: false,
  });

  const primaryStatKey = activeIndices.NDVI
    ? "NDVI"
    : activeIndices.NDWI
      ? "NDWI"
      : activeIndices.NSMI
        ? "NSMI"
        : "NDVI";

  const rawTimeseries = useMemo(
    () => (Array.isArray(timeseries) ? timeseries : []),
    [timeseries]
  );

  const rawStats = useMemo(
    () => computeRawSeriesStats(rawTimeseries, primaryStatKey),
    [rawTimeseries, primaryStatKey]
  );

  const visualSmoothedValues = useMemo(
    () =>
      selectedDerivatives.smoothed
        ? buildSeparateVisualSmoothedValues(rawTimeseries, primaryStatKey)
        : [],
    [selectedDerivatives.smoothed, rawTimeseries, primaryStatKey]
  );

  const derivativeTimeseries = useMemo(() => {
    if (!selectedDerivatives.d1 && !selectedDerivatives.d2) return [];
    if (rawTimeseries.length === 0) return [];
    return computeDerivatives(interpolateNulls(rawTimeseries));
  }, [rawTimeseries, selectedDerivatives.d1, selectedDerivatives.d2]);

  const toggleIndex = (key) =>
    setActiveIndices((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleDerivative = (key) =>
    setSelectedDerivatives((prev) => ({ ...prev, [key]: !prev[key] }));

  const chartData = useMemo(() => {
    if (rawTimeseries.length === 0) return null;
    const labels = rawTimeseries.map((d) => d.date);
    const datasets = [];

    if (selectedDerivatives.d2 && derivativeTimeseries.length > 0) {
      datasets.push({
        label: `${primaryStatKey} 2nd Derivative (d2)`,
        data: derivativeTimeseries.map((d) => d[`${primaryStatKey}_d2`] ?? null),
        borderColor: "#15803d",
        borderDash: [2, 3],
        borderWidth: 1.75,
        pointRadius: 0,
        spanGaps: true,
        tension: 0.35,
      });
    }

    if (selectedDerivatives.d1 && derivativeTimeseries.length > 0) {
      datasets.push({
        label: `${primaryStatKey} 1st Derivative (d1)`,
        data: derivativeTimeseries.map((d) => d[`${primaryStatKey}_d1`] ?? null),
        borderColor: "#16a34a",
        borderDash: [6, 4],
        borderWidth: 1.75,
        pointRadius: 0,
        spanGaps: true,
        tension: 0.35,
      });
    }

    if (selectedDerivatives.smoothed && visualSmoothedValues.length > 0) {
      datasets.push({
        label: `${primaryStatKey} SG Smoothed (Visual)`,
        data: visualSmoothedValues,
        borderColor: isDark ? "#38bdf8" : "#0284c7",
        borderWidth: 2.25,
        pointRadius: 0,
        spanGaps: true,
        tension: 0.35,
      });
    }

    if (activeIndices.NDVI && selectedDerivatives.raw) {
      datasets.push({
        label: "NDVI (10m Raw)",
        data: rawTimeseries.map((d) => (typeof d.NDVI === "number" ? d.NDVI : null)),
        borderColor: isDark ? "#34d399" : "#059669",
        backgroundColor: isDark ? "#34d399" : "#059669",
        borderWidth: 2,
        pointRadius: 2.5,
        pointHoverRadius: 5,
        spanGaps: false,
        tension: 0.12,
      });
    }

    if (activeIndices.NDWI && selectedDerivatives.raw) {
      datasets.push({
        label: "NDWI (10m Raw)",
        data: rawTimeseries.map((d) => (typeof d.NDWI === "number" ? d.NDWI : null)),
        borderColor: isDark ? "#38bdf8" : "#0b4d78",
        backgroundColor: isDark ? "#38bdf8" : "#0b4d78",
        borderWidth: 2,
        pointRadius: 2.5,
        pointHoverRadius: 5,
        spanGaps: false,
        tension: 0.12,
      });
    }

    if (activeIndices.NSMI && selectedDerivatives.raw) {
      datasets.push({
        label: "NSMI (20m SWIR Proxy)",
        data: rawTimeseries.map((d) => (typeof d.NSMI === "number" ? d.NSMI : null)),
        borderColor: isDark ? "#fbbf24" : "#d97706",
        backgroundColor: isDark ? "#fbbf24" : "#d97706",
        borderWidth: 2,
        pointRadius: 2.5,
        pointHoverRadius: 5,
        spanGaps: false,
        tension: 0.12,
      });
    }

    return { labels, datasets };
  }, [
    rawTimeseries,
    activeIndices,
    selectedDerivatives,
    derivativeTimeseries,
    visualSmoothedValues,
    primaryStatKey,
    isDark,
  ]);

  const chartOptions = useMemo(() => {
    const gridColor = isDark ? "rgba(148, 163, 184, 0.12)" : "rgba(6, 27, 50, 0.08)";
    const textColor = isDark ? "#94b0c2" : "#536878";

    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: {
            color: textColor,
            boxWidth: 10,
            usePointStyle: true,
            font: { size: 11, family: "'Plus Jakarta Sans', sans-serif" },
          },
        },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const idx = items?.[0]?.dataIndex;
              if (idx == null || !rawTimeseries[idx]) return [];
              const row = rawTimeseries[idx];
              const lines = [];
              if (row.cloud_pct != null) lines.push(`Scene Cloud: ${row.cloud_pct}%`);
              const px =
                primaryStatKey === "NSMI"
                  ? row.valid_pixel_count_20m ?? row.valid_pixel_count
                  : row.valid_pixel_count_10m ?? row.valid_pixel_count;
              if (px != null) lines.push(`Valid Pixels: ${px}`);
              if (!row.valid) lines.push(row.mask_reason || "Missing / Cloud-masked");
              return lines;
            },
          },
        },
      },
      scales: {
        x: {
          title: {
            display: true,
            text: "Acquisition Date",
            color: textColor,
            font: { size: 11, weight: "600" },
          },
          grid: { color: gridColor },
          ticks: { color: textColor, maxRotation: 0, autoSkipPadding: 18, font: { size: 10 } },
        },
        y: {
          grace: "10%",
          title: {
            display: true,
            text: "Spectral Index & Derivatives",
            color: textColor,
            font: { size: 11, weight: "600" },
          },
          grid: { color: gridColor },
          ticks: { color: textColor, font: { size: 10 } },
        },
      },
    };
  }, [isDark, rawTimeseries, primaryStatKey]);

  const handleDownloadCsv = () => {
    if (!rawTimeseries.length) return;
    const lat = activePond?.centroid?.lat?.toFixed(5) ?? "";
    const lng = activePond?.centroid?.lng?.toFixed(5) ?? "";
    const headers = [
      "date",
      "lat",
      "lng",
      "NDVI",
      "NDWI",
      "NSMI",
      "NDVI_sg_visual",
      "NDVI_d1",
      "NDVI_d2",
      "cloud_pct",
      "valid_pixel_count_10m",
      "valid_pixel_count_20m",
      "masked",
      "mask_reason",
    ];
    const rows = rawTimeseries.map((d, i) => [
      d.date ?? "",
      lat,
      lng,
      d.NDVI ?? "",
      d.NDWI ?? "",
      d.NSMI ?? "",
      visualSmoothedValues[i] ?? "",
      derivativeTimeseries[i]?.NDVI_d1 ?? "",
      derivativeTimeseries[i]?.NDVI_d2 ?? "",
      d.cloud_pct ?? "",
      d.valid_pixel_count_10m ?? "",
      d.valid_pixel_count_20m ?? "",
      d.masked ? "true" : "false",
      `"${String(d.mask_reason || "").replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sentinel2_timeseries_${lat || "aoi"}_${lng || "data"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2.5">
      {/* Compact Header & Spectral / Derivative Toggles */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2
              className="text-sm font-bold text-[#061b32] dark:text-white m-0"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Time-Series Analysis
            </h2>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-[#536878] dark:text-[#94b0c2] truncate">
              {activePond
                ? `${activePond.name} · Gaps mark cloud-masked acquisitions`
                : "Select a pond or map coordinate above"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={!rawTimeseries.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#0b4d78] text-[#0b4d78] dark:text-[#7dd3fc] dark:border-[#38bdf8] hover:bg-[#0b4d78] hover:text-white disabled:opacity-40 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            {onExportPhenology && (
              <button
                type="button"
                onClick={onExportPhenology}
                disabled={!rawTimeseries.length}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#059669] hover:bg-[#047857] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Sprout className="w-3.5 h-3.5" />
                <span>Export Phenology</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1b324d]">
          <div className="flex flex-wrap items-center gap-1 bg-[#f4f8f7] dark:bg-[#07111e] p-0.5 rounded-md border border-slate-200 dark:border-[#1b324d]">
            {[
              { id: "NDVI", label: "NDVI (10m)" },
              { id: "NDWI", label: "NDWI (10m)" },
              { id: "NSMI", label: "NSMI (20m)" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleIndex(opt.id)}
                className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeIndices[opt.id]
                    ? "bg-[#061b32] text-white dark:bg-[#bdeec8] dark:text-[#061b32]"
                    : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-[#f4f8f7] dark:bg-[#07111e] p-0.5 rounded-md border border-slate-200 dark:border-[#1b324d]">
            {[
              { id: "raw", label: "Raw" },
              { id: "smoothed", label: "SG Smoothed" },
              { id: "d1", label: "1st Deriv (d1)" },
              { id: "d2", label: "2nd Deriv (d2)" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleDerivative(opt.id)}
                className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  selectedDerivatives[opt.id]
                    ? "bg-[#0b4d78] text-white dark:bg-[#38bdf8] dark:text-[#061b32]"
                    : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {backendError && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{backendError}</span>
        </div>
      )}

      {/* Compact 5-Card Raw Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {[
          { label: `${primaryStatKey} Mean`, val: formatMetricValue(rawStats.mean) },
          { label: `${primaryStatKey} Median`, val: formatMetricValue(rawStats.median) },
          {
            label: `${primaryStatKey} Min / Max`,
            val:
              rawStats.min != null && rawStats.max != null
                ? `${Number(rawStats.min).toFixed(3)} / ${Number(rawStats.max).toFixed(3)}`
                : "Missing",
          },
          { label: "Valid Obs", val: `${rawStats.observation_count}` },
          { label: "Masked Gaps", val: `${rawStats.missing_count}` },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2"
          >
            <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">{card.label}</div>
            <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-[#059669] dark:text-[#34d399]">
              {loadingSeries ? "Loading..." : card.val}
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Chart Viewport */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3">
        <div className="h-[330px]">
          {loadingSeries ? (
            <div className="h-full flex items-center justify-center text-xs text-[#536878] dark:text-[#94b0c2]">
              Loading Sentinel-2 time series from Google Earth Engine...
            </div>
          ) : chartData ? (
            <Line data={chartData} options={chartOptions} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-[#536878] dark:text-[#94b0c2]">
              {activePond
                ? "No observations returned for the selected window."
                : "Select a pond in the Overview or Farm Ponds section to view its time series."}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
