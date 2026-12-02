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
import { RefreshCw, AlertCircle } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";
import { buildYearComparisonCharts } from "../../utils/timeseriesUtils";
import { formatMetricValue } from "./demoUtils";

ChartJS.register(LineElement, PointElement, CategoryScale, LinearScale, Legend, Tooltip);

const AVAILABLE_YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
const YEAR_PALETTE = ["#0b4d78", "#d97706", "#7c3aed", "#0891b2", "#dc2626", "#4f46e5"];

export default function DemoYearComparison({
  activePond,
  filters,
  timeseries,
  compareYears,
  compareSeriesMap,
  loadingCompare,
  compareError,
  onToggleCompareYear,
  onClearCompareYears,
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [valueKey, setValueKey] = useState("NDVI");

  const baselineLabel = useMemo(() => {
    const s = filters.start_date.slice(0, 4);
    const e = filters.end_date.slice(0, 4);
    return e !== s ? `${s}-${e}` : s;
  }, [filters.start_date, filters.end_date]);

  const aligned = useMemo(
    () =>
      buildYearComparisonCharts({
        baselineSeries: timeseries,
        compareYears,
        compareSeriesMap,
        baselineLabel,
        valueKey,
      }),
    [timeseries, compareYears, compareSeriesMap, baselineLabel, valueKey]
  );

  const gridColor = isDark ? "rgba(148, 163, 184, 0.12)" : "rgba(6, 27, 50, 0.08)";
  const textColor = isDark ? "#94b0c2" : "#536878";

  const overlayChartData = useMemo(() => {
    if (!aligned.shortLabels.length) return null;
    return {
      labels: aligned.shortLabels,
      datasets: [
        {
          label: aligned.baselineLegend,
          data: aligned.baselineValues,
          borderColor: isDark ? "#34d399" : "#059669",
          borderWidth: 2,
          pointRadius: 1.5,
          spanGaps: false,
          tension: 0.12,
        },
        ...aligned.compareCurves.map((c, idx) => ({
          label: `${c.year} (${valueKey})`,
          data: c.values,
          borderColor: YEAR_PALETTE[idx % YEAR_PALETTE.length],
          borderWidth: 1.85,
          borderDash: [4, 3],
          pointRadius: 1.5,
          spanGaps: false,
          tension: 0.15,
        })),
      ],
    };
  }, [aligned, isDark, valueKey]);

  const deltaChartData = useMemo(() => {
    if (!aligned.diffCurves.length || !aligned.shortLabels.length) return null;
    const datasets = aligned.diffCurves.map((c, idx) => ({
      label: `Δ ${c.year} vs ${baselineLabel}`,
      data: c.values,
      borderColor: YEAR_PALETTE[idx % YEAR_PALETTE.length],
      backgroundColor: idx === 0 ? "rgba(5, 150, 105, 0.1)" : "transparent",
      borderWidth: 1.85,
      fill: idx === 0,
      pointRadius: 1.5,
      spanGaps: false,
      tension: 0.15,
    }));
    datasets.push({
      label: "Zero Baseline (0.00)",
      data: Array(aligned.shortLabels.length).fill(0),
      borderColor: "#94a3b8",
      borderWidth: 1,
      borderDash: [3, 3],
      pointRadius: 0,
    });
    return { labels: aligned.shortLabels, datasets };
  }, [aligned, baselineLabel]);

  return (
    <div className="space-y-2.5">
      {/* Year Selector & Index Toggle */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2
              className="text-sm font-bold text-[#061b32] dark:text-white m-0"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Multi-Year Seasonal Comparison
            </h2>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-[#536878] dark:text-[#94b0c2] truncate">
              Independent Sentinel-2 annual windows · Cloud gaps preserved
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#1b324d] bg-[#f4f8f7] dark:bg-[#07111e] p-0.5 gap-0.5">
              {["NDVI", "NDWI", "NSMI"].map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setValueKey(key)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors ${
                    valueKey === key
                      ? "bg-[#061b32] text-white dark:bg-[#bdeec8] dark:text-[#061b32]"
                      : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>
            {compareYears.length > 0 && (
              <button
                type="button"
                onClick={onClearCompareYears}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#1b324d] text-xs font-semibold text-red-700 dark:text-red-400 hover:border-red-400 cursor-pointer"
              >
                Clear ({compareYears.length})
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-slate-200 dark:border-[#1b324d]">
          <span className="text-xs text-[#536878] dark:text-[#94b0c2] mr-1">
            Compare vs {baselineLabel}:
          </span>
          {AVAILABLE_YEARS.map((yr) => {
            const active = compareYears.includes(yr);
            return (
              <button
                key={yr}
                type="button"
                disabled={!activePond}
                onClick={() => onToggleCompareYear(yr)}
                className={`px-2 py-0.5 rounded text-xs font-mono tabular-nums font-semibold border transition-colors cursor-pointer disabled:opacity-40 ${
                  active
                    ? "bg-[#061b32] text-white border-[#061b32] dark:bg-[#bdeec8] dark:text-[#061b32] dark:border-[#bdeec8]"
                    : "bg-white dark:bg-[#07111e] text-[#536878] dark:text-slate-300 border-slate-200 dark:border-[#1b324d] hover:border-[#0b4d78]"
                }`}
              >
                {yr}
              </button>
            );
          })}
          {loadingCompare && (
            <span className="inline-flex items-center gap-1 text-xs text-[#0b4d78] dark:text-[#7dd3fc] ml-2">
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>Fetching year series...</span>
            </span>
          )}
        </div>
      </section>

      {compareError && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{compareError}</span>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3">
          <div className="flex items-center justify-between mb-1.5">
            <h3 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
              Seasonal Curve Overlay ({valueKey})
            </h3>
            {aligned.axisNote && (
              <span className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
                5-day uninterpolated bins
              </span>
            )}
          </div>
          <div className="h-[260px]">
            {overlayChartData ? (
              <Line
                data={overlayChartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  animation: false,
                  plugins: { legend: { labels: { color: textColor, font: { size: 11 } } } },
                  scales: {
                    x: { grid: { color: gridColor }, ticks: { color: textColor, font: { size: 10 } } },
                    y: {
                      grace: "10%",
                      grid: { color: gridColor },
                      ticks: { color: textColor, font: { size: 10 } },
                    },
                  },
                }}
              />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#536878] dark:text-[#94b0c2]">
                Select a pond and load baseline observations first.
              </div>
            )}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3">
          <div className="flex items-center justify-between mb-1.5">
            <h3 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
              Year-over-Year Observed Difference (Δ {valueKey})
            </h3>
            <span className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
              Calculated only where both years are clear
            </span>
          </div>
          <div className="h-[260px]">
            {deltaChartData ? (
              <Line
                data={deltaChartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  animation: false,
                  plugins: { legend: { labels: { color: textColor, font: { size: 11 } } } },
                  scales: {
                    x: { grid: { color: gridColor }, ticks: { color: textColor, font: { size: 10 } } },
                    y: { grace: "15%", grid: { color: gridColor }, ticks: { color: textColor, font: { size: 10 } } },
                  },
                }}
              />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#536878] dark:text-[#94b0c2]">
                Select comparison years above to compute observed spectral differences.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Independent Per-Year Raw Stats Table */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1b324d] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
            Independent Per-Year Raw Statistics ({valueKey})
          </h3>
          <span className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
            Observed spectral differences do not isolate rainfall or management causality alone.
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
              <tr>
                <th className="text-left font-semibold px-3 py-2">Period</th>
                <th className="text-right font-semibold px-3 py-2">Mean</th>
                <th className="text-right font-semibold px-3 py-2">Median</th>
                <th className="text-right font-semibold px-3 py-2">Min</th>
                <th className="text-right font-semibold px-3 py-2">Max</th>
                <th className="text-right font-semibold px-3 py-2">Valid Obs</th>
                <th className="text-right font-semibold px-3 py-2">Masked Gaps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
              {aligned.perYearStats.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3 py-4 text-center font-sans text-[#536878] dark:text-[#94b0c2]"
                  >
                    No yearly series loaded yet.
                  </td>
                </tr>
              ) : (
                aligned.perYearStats.map((row) => (
                  <tr key={row.label}>
                    <td className="px-3 py-2 font-sans font-semibold text-[#061b32] dark:text-white">
                      {row.label} {row.isBaseline ? "(Baseline)" : ""}
                    </td>
                    <td className="px-3 py-2 text-right">{formatMetricValue(row.mean)}</td>
                    <td className="px-3 py-2 text-right">{formatMetricValue(row.median)}</td>
                    <td className="px-3 py-2 text-right">{formatMetricValue(row.min)}</td>
                    <td className="px-3 py-2 text-right">{formatMetricValue(row.max)}</td>
                    <td className="px-3 py-2 text-right text-[#059669] dark:text-[#34d399]">
                      {row.observation_count}
                    </td>
                    <td className="px-3 py-2 text-right text-amber-700 dark:text-amber-400">
                      {row.missing_count}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
