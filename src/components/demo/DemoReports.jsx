import React, { useMemo } from "react";
import { Download, Printer, AlertCircle } from "lucide-react";
import { formatArea } from "../../utils/geometryUtils";
import { computePerYearRawStats } from "../../utils/timeseriesUtils";
import { formatMetricValue } from "./demoUtils";

export default function DemoReports({
  activePond,
  filters,
  timeseries,
  seriesStats,
  compositeState,
  pondZonalResult,
  compareYears,
  compareSeriesMap,
  backendError,
}) {
  const canExport =
    Boolean(activePond) &&
    Array.isArray(timeseries) &&
    timeseries.length > 0 &&
    !backendError;

  const areaInfo = formatArea(activePond?.areaSqM);

  const perYearRows = useMemo(() => {
    if (!timeseries?.length) return [];
    return computePerYearRawStats({
      baselineSeries: timeseries,
      compareYears,
      compareSeriesMap,
      baselineLabel: `${filters.start_date}..${filters.end_date}`,
      valueKey: "NDVI",
    });
  }, [timeseries, compareYears, compareSeriesMap, filters.start_date, filters.end_date]);

  const handleDownloadCsv = () => {
    if (!canExport) return;
    const headers = [
      "pond_name",
      "centroid_lat",
      "centroid_lng",
      "mapped_area_m2",
      "date",
      "scene_id",
      "NDVI",
      "NDWI",
      "NSMI",
      "cloud_pct",
      "valid_pixel_count_10m",
      "valid_pixel_count_20m",
      "valid",
      "mask_reason",
    ];

    const escapeCsv = (val) => {
      if (val === null || val === undefined) return "";
      const s = String(val);
      return s.includes(",") || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const rows = timeseries.map((r) => [
      activePond.name,
      activePond.centroid?.lat ?? "",
      activePond.centroid?.lng ?? "",
      activePond.areaSqM != null ? Math.round(activePond.areaSqM) : "",
      r.date,
      r.scene_id ?? "",
      r.NDVI ?? "",
      r.NDWI ?? "",
      r.NSMI ?? "",
      r.cloud_pct ?? "",
      r.valid_pixel_count_10m ?? r.valid_pixel_count ?? "",
      r.valid_pixel_count_20m ?? "",
      r.valid ? "true" : "false",
      r.mask_reason ?? "",
    ]);

    const csvText = [headers, ...rows]
      .map((row) => row.map(escapeCsv).join(","))
      .join("\n");

    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = (activePond.name || "pond").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    a.download = `${safeName}_${filters.start_date}_to_${filters.end_date}_observations.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    if (!canExport) return;
    window.print();
  };

  return (
    <div className="space-y-2.5">
      {/* Export Action Bar */}
      <section className="no-print rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h2
            className="text-sm font-bold text-[#061b32] dark:text-white m-0"
            style={{ fontFamily: "Georgia, serif" }}
          >
            Scientific Data &amp; Reports
          </h2>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-[#536878] dark:text-[#94b0c2] truncate">
            Exports enable only with verified Google Earth Engine observations
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#bdeec8] dark:text-[#061b32] text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handlePrintPdf}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-[#0b4d78] text-[#0b4d78] dark:text-[#7dd3fc] dark:border-[#38bdf8] bg-white dark:bg-[#07111e] text-xs font-semibold hover:bg-[#0b4d78] hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
        </div>
      </section>

      {!canExport ? (
        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-4 flex items-start gap-2.5 text-xs text-[#536878] dark:text-[#94b0c2]">
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#061b32] dark:text-white">
              Exports Unavailable Without Real Backend Results
            </div>
            <p className="m-0 mt-0.5 leading-relaxed">
              {backendError
                ? `The Earth Engine backend reported an error (${backendError}). CSV and PDF exports remain disabled so unverified or simulated values are never exported.`
                : "Select a farm pond or AOI and load Sentinel-2 observations from the backend to enable CSV and PDF exports."}
            </p>
          </div>
        </div>
      ) : (
        /* Printable Scientific Report Preview */
        <article className="print-container rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-4 space-y-4">
          <header className="pb-3 border-b border-slate-200 dark:border-[#1b324d] flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
                Jal Sanchay · ISRO &amp; Siddhartha Academy · COPERNICUS/S2_SR_HARMONIZED
              </div>
              <h3
                className="text-base font-bold text-[#061b32] dark:text-white m-0 mt-0.5"
                style={{ fontFamily: "Georgia, serif" }}
              >
                {activePond.name}
              </h3>
              <div className="text-xs font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] mt-0.5">
                {activePond.centroid.lat.toFixed(5)}°N, {activePond.centroid.lng.toFixed(5)}°E ·{" "}
                {areaInfo.primary} · Window {filters.start_date} to {filters.end_date} (Cloud ≤{" "}
                {filters.max_cloud}%)
              </div>
            </div>
            <div className="text-xs font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
              Generated {new Date().toISOString().slice(0, 10)}
            </div>
          </header>

          {/* Raw Spectral Summary */}
          <section className="space-y-1.5">
            <h4 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
              Spectral Index Summary (Raw Uninterpolated Observations)
            </h4>
            <div className="overflow-x-auto border border-slate-200 dark:border-[#1b324d] rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-1.5">Index</th>
                    <th className="text-right font-semibold px-3 py-1.5">Mean</th>
                    <th className="text-right font-semibold px-3 py-1.5">Median</th>
                    <th className="text-right font-semibold px-3 py-1.5">Min</th>
                    <th className="text-right font-semibold px-3 py-1.5">Max</th>
                    <th className="text-right font-semibold px-3 py-1.5">Valid Obs</th>
                    <th className="text-right font-semibold px-3 py-1.5">Masked</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
                  {[
                    { name: "NDVI (10m)", s: seriesStats?.ndvi },
                    { name: "NDWI (10m)", s: seriesStats?.ndwi },
                    { name: "NSMI (20m SWIR)", s: seriesStats?.nsmi },
                  ].map((row) => (
                    <tr key={row.name}>
                      <td className="px-3 py-1.5 font-sans font-semibold text-[#061b32] dark:text-white">
                        {row.name}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatMetricValue(row.s?.mean)}</td>
                      <td className="px-3 py-1.5 text-right">{formatMetricValue(row.s?.median)}</td>
                      <td className="px-3 py-1.5 text-right">{formatMetricValue(row.s?.min)}</td>
                      <td className="px-3 py-1.5 text-right">{formatMetricValue(row.s?.max)}</td>
                      <td className="px-3 py-1.5 text-right text-[#059669] dark:text-[#34d399]">
                        {row.s?.observation_count ?? 0}
                      </td>
                      <td className="px-3 py-1.5 text-right text-amber-700 dark:text-amber-400">
                        {row.s?.missing_count ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Optional Pond Zonal & Composite Metadata */}
          {(compositeState?.status || pondZonalResult) && (
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {compositeState?.status && (
                <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] p-2.5 space-y-0.5 bg-[#f4f8f7] dark:bg-[#07111e]">
                  <div className="font-semibold text-[#061b32] dark:text-white">
                    Composite Layer Metadata
                  </div>
                  <div className="font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                    {compositeState.status.index} ({compositeState.status.nativeResolutionM}m) ·{" "}
                    {compositeState.status.imageCount}/{compositeState.status.totalSceneCount} scenes
                  </div>
                </div>
              )}
              {pondZonalResult && (
                <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] p-2.5 space-y-0.5 bg-[#f4f8f7] dark:bg-[#07111e]">
                  <div className="font-semibold text-[#061b32] dark:text-white">
                    Pond Core vs Surrounding Land
                  </div>
                  <div className="font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                    Pond NDWI: {formatMetricValue(pondZonalResult.pond_zone?.NDWI, 3)} · Water
                    Persistence:{" "}
                    {pondZonalResult.pond_zone?.water_persistence_pct != null
                      ? `${pondZonalResult.pond_zone.water_persistence_pct}%`
                      : "Missing"}{" "}
                    · Surrounding NDVI:{" "}
                    {formatMetricValue(pondZonalResult.surrounding_agriculture_zone?.NDVI, 3)}
                  </div>
                </div>
              )}
            </section>
          )}

          {perYearRows.length > 1 && (
            <section className="space-y-1.5">
              <h4 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
                Multi-Year Comparison Raw NDVI Summary
              </h4>
              <div className="overflow-x-auto border border-slate-200 dark:border-[#1b324d] rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
                    <tr>
                      <th className="text-left font-semibold px-3 py-1.5">Period</th>
                      <th className="text-right font-semibold px-3 py-1.5">Mean NDVI</th>
                      <th className="text-right font-semibold px-3 py-1.5">Median</th>
                      <th className="text-right font-semibold px-3 py-1.5">Valid Obs</th>
                      <th className="text-right font-semibold px-3 py-1.5">Masked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
                    {perYearRows.map((r) => (
                      <tr key={r.label}>
                        <td className="px-3 py-1.5 font-sans font-semibold">{r.label}</td>
                        <td className="px-3 py-1.5 text-right">{formatMetricValue(r.mean)}</td>
                        <td className="px-3 py-1.5 text-right">{formatMetricValue(r.median)}</td>
                        <td className="px-3 py-1.5 text-right">{r.observation_count}</td>
                        <td className="px-3 py-1.5 text-right">{r.missing_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Observation Sample Preview */}
          <section className="space-y-1.5">
            <h4 className="text-xs font-semibold text-[#061b32] dark:text-white m-0">
              Observation Log ({timeseries.length} acquisitions)
            </h4>
            <div className="overflow-x-auto border border-slate-200 dark:border-[#1b324d] rounded-lg max-h-[240px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-1.5">Date</th>
                    <th className="text-right font-semibold px-3 py-1.5">NDVI</th>
                    <th className="text-right font-semibold px-3 py-1.5">NDWI</th>
                    <th className="text-right font-semibold px-3 py-1.5">NSMI</th>
                    <th className="text-right font-semibold px-3 py-1.5">Cloud %</th>
                    <th className="text-left font-semibold px-3 py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
                  {timeseries.map((row, idx) => (
                    <tr key={`${row.date}-${idx}`}>
                      <td className="px-3 py-1.5">{row.date}</td>
                      <td className="px-3 py-1.5 text-right">
                        {row.NDVI != null ? Number(row.NDVI).toFixed(4) : "Masked"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {row.NDWI != null ? Number(row.NDWI).toFixed(4) : "Masked"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {row.NSMI != null ? Number(row.NSMI).toFixed(4) : "Masked"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {row.cloud_pct != null ? `${row.cloud_pct}%` : "--"}
                      </td>
                      <td className="px-3 py-1.5 font-sans">
                        {row.valid ? "Clear" : row.mask_reason || "Masked"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </article>
      )}
    </div>
  );
}
