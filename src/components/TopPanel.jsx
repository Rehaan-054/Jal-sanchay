import React, { useRef } from "react";
import { Link } from "react-router-dom";
import {
  Layers,
  Download,
  Sprout,
  Smartphone,
  RefreshCw,
  CheckCircle2,
  FileJson,
  AlertCircle,
  LayoutPanelLeft,
  Pentagon,
} from "lucide-react";

export function TopPanel({
  form,
  setForm,
  indexType,
  setIndexType,
  fetchComposite,
  loadingComposite,
  compositeStatus,
  downloadUrl,
  exportToPhenology,
  onImportLocationJson,
  onAnalyzePolygon,
  loadingTimeseries,
  locationImportStatus,
  apiError,
}) {
  const jsonInputRef = useRef(null);
  const nativeResLabel = indexType === "NSMI" ? "20m (SWIR B11/B12)" : "10m (VNIR)";

  return (
    <div className="bg-white border-b border-slate-200 px-4 sm:px-7 py-4 shrink-0 shadow-xs">
      <div className="max-w-[1440px] mx-auto space-y-3.5">
        {/* Title & Utility Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[#536878]">
              Agri-Intelligence · COPERNICUS/S2_SR_HARMONIZED ({nativeResLabel})
            </div>
            <h1
              className="text-xl sm:text-2xl font-bold text-[#061b32] m-0 mt-0.5 leading-snug tracking-tight"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Impact Evaluation
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {compositeStatus && !apiError && (
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-mono tabular-nums font-semibold ${
                  compositeStatus.emptyPeriod ? "text-amber-700" : "text-[#059669]"
                }`}
              >
                {compositeStatus.emptyPeriod ? (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {compositeStatus.emptyPeriod
                    ? `${compositeStatus.index} empty period · 0/${compositeStatus.totalSceneCount ?? 0} scenes pass mask`
                    : `${compositeStatus.index} median (${compositeStatus.nativeResolutionM || (compositeStatus.index === "NSMI" ? 20 : 10)}m) · ${compositeStatus.dateRange} · ${compositeStatus.imageCount}/${compositeStatus.totalSceneCount ?? compositeStatus.imageCount} scenes`}
                </span>
              </div>
            )}

            {apiError && (
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-md max-w-md truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate" title={apiError}>
                  {apiError}
                </span>
              </div>
            )}

            {locationImportStatus && !apiError && (
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-mono tabular-nums font-medium ${
                  locationImportStatus.type === "err" ? "text-red-600" : "text-[#0b4d78]"
                }`}
              >
                {locationImportStatus.type === "err" ? (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{locationImportStatus.message}</span>
              </div>
            )}

            <Link
              to="/demo"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0b4d78] bg-[#061b32] hover:bg-[#0b4d78] text-white text-xs font-semibold transition-colors whitespace-nowrap"
              title="Open full light/dark scientific platform UI demo"
            >
              <LayoutPanelLeft className="w-3.5 h-3.5" />
              <span>Platform Demo</span>
            </Link>

            <Link
              to="/impact-demo"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0b4d78] bg-[#f4f8f7] hover:bg-[#0b4d78] text-[#061b32] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap"
              title="Preview Impact Evaluation workbench UI"
            >
              <LayoutPanelLeft className="w-3.5 h-3.5" />
              <span>UI Demo</span>
            </Link>

            <Link
              to="/mobile-demo"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] text-[#061b32] text-xs font-semibold transition-colors whitespace-nowrap"
              title="Preview mobile sectioning layout demo"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#0b4d78]" />
              <span>Mobile Demo</span>
            </Link>
          </div>
        </div>

        {/* Parameters & Action Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-[1fr_1fr_0.75fr_0.9fr_auto_auto_auto_auto_auto] gap-2.5 items-end">
          {/* Start Date */}
          <div>
            <label className="block text-xs font-semibold text-[#536878] mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums text-[#061b32] bg-white focus:outline-none focus:border-[#0b4d78]"
            />
          </div>

          {/* End Date */}
          <div>
            <label className="block text-xs font-semibold text-[#536878] mb-1">
              End Date
            </label>
            <input
              type="date"
              value={form.end_date}
              onChange={(e) => setForm({ ...form, end_date: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums text-[#061b32] bg-white focus:outline-none focus:border-[#0b4d78]"
            />
          </div>

          {/* Cloud Coverage */}
          <div>
            <label className="block text-xs font-semibold text-[#536878] mb-1">
              Max Cloud %
            </label>
            <input
              type="number"
              min="0"
              max="100"
              value={form.max_cloud}
              onChange={(e) => setForm({ ...form, max_cloud: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums text-[#061b32] bg-white focus:outline-none focus:border-[#0b4d78]"
            />
          </div>

          {/* Index Type */}
          <div>
            <label className="block text-xs font-semibold text-[#536878] mb-1">
              Index Type
            </label>
            <select
              value={indexType}
              onChange={(e) => setIndexType(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-medium text-[#061b32] bg-white cursor-pointer focus:outline-none focus:border-[#0b4d78]"
            >
              <option value="NDVI">NDVI (10m)</option>
              <option value="NDWI">NDWI (10m)</option>
              <option value="NSMI">NSMI (20m SWIR)</option>
              <option value="TRUE_COLOR">True Color (10m)</option>
            </select>
          </div>

          {/* Load Composite */}
          <button
            type="button"
            onClick={fetchComposite}
            disabled={loadingComposite}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer shadow-xs"
          >
            {loadingComposite ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Layers className="w-3.5 h-3.5" />
            )}
            <span>{loadingComposite ? "Loading..." : "Load Composite"}</span>
          </button>

          {/* Regional Polygon AOI Timeseries */}
          {onAnalyzePolygon && (
            <button
              type="button"
              onClick={onAnalyzePolygon}
              disabled={loadingTimeseries}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] hover:bg-[#f4f8f7] disabled:opacity-60 text-[#061b32] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              title="Extract regional Sentinel-2 time series over the active GeoJSON AOI polygon"
            >
              <Pentagon className="w-3.5 h-3.5 text-[#0b4d78]" />
              <span>AOI Series</span>
            </button>
          )}

          {/* Import .json Location File */}
          {onImportLocationJson && (
            <>
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,.geojson,application/json,application/geo+json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportLocationJson(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] hover:bg-[#f4f8f7] text-[#061b32] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                title="Import a .json or .geojson AOI polygon or point coordinate"
              >
                <FileJson className="w-3.5 h-3.5 text-[#0b4d78]" />
                <span>Import .json</span>
              </button>
            </>
          )}

          {/* Download GeoTIFF */}
          {downloadUrl && (
            <a
              href={downloadUrl}
              download={`${indexType}_${form.start_date}_to_${form.end_date}.tif`}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-[#0b4d78] bg-white hover:bg-[#0b4d78] text-[#0b4d78] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download {indexType} GeoTIFF</span>
            </a>
          )}

          {/* Export to Phenological Analysis */}
          {exportToPhenology && (
            <button
              type="button"
              onClick={exportToPhenology}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer shadow-xs"
              title="Export Sentinel-2 time-series data to Phenological Analysis"
            >
              <Sprout className="w-3.5 h-3.5" />
              <span>Export to Phenological Analysis</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}