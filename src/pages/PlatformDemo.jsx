import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Sun,
  Moon,
  RefreshCw,
  AlertCircle,
  Upload,
  Layers,
  Download,
  Sprout,
  Bot,
  CheckCircle2,
} from "lucide-react";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../context/AuthContext";
import { parseGeoJsonToPonds, buildPondRecord } from "../utils/geometryUtils";
import { computeRawSeriesStats } from "../utils/timeseriesUtils";
import {
  cachedGetComposite,
  cachedGetTimeseries,
  cachedAnalyzePond,
} from "../utils/geeCache";
import { getGeoTiffDownloadUrl, resolveBackendUrl } from "../services/api";

const DemoOverview = lazy(() => import("../components/demo/DemoOverview"));
const DemoSatelliteExplorer = lazy(() => import("../components/demo/DemoSatelliteExplorer"));
const DemoFarmPonds = lazy(() => import("../components/demo/DemoFarmPonds"));
const DemoTimeseries = lazy(() => import("../components/demo/DemoTimeseries"));
const DemoYearComparison = lazy(() => import("../components/demo/DemoYearComparison"));
const DemoReports = lazy(() => import("../components/demo/DemoReports"));
const DemoCurveAssistant = lazy(() => import("../components/demo/DemoCurveAssistant"));

const PONDS_STORAGE_KEY = "jal_sanchay_ponds";

const NAV_TABS = [
  { id: "overview", label: "Overview" },
  { id: "explorer", label: "Satellite Explorer" },
  { id: "ponds", label: "Farm Ponds" },
  { id: "timeseries", label: "Time-Series" },
  { id: "comparison", label: "Year Comparison" },
  { id: "reports", label: "Reports" },
];

function SectionFallback() {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-5 text-xs text-[#536878] dark:text-slate-400">
      Loading workspace module...
    </div>
  );
}

function buildCompositeSamplingGeometry(pond) {
  if (!pond) return null;
  if (pond.geometry) return pond.geometry;
  if (!pond.centroid) return null;
  const delta = 0.005;
  const minLng = Number((pond.centroid.lng - delta).toFixed(5));
  const minLat = Number((pond.centroid.lat - delta).toFixed(5));
  const maxLng = Number((pond.centroid.lng + delta).toFixed(5));
  const maxLat = Number((pond.centroid.lat + delta).toFixed(5));
  return {
    type: "Polygon",
    coordinates: [
      [
        [minLng, minLat],
        [minLng, maxLat],
        [maxLng, maxLat],
        [maxLng, minLat],
        [minLng, minLat],
      ],
    ],
  };
}

export default function PlatformDemo() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();
  const importInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState("overview");
  const [assistantOpen, setAssistantOpen] = useState(false);

  const [ponds, setPonds] = useState(() => {
    try {
      const saved = localStorage.getItem(PONDS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [activePond, setActivePond] = useState(() => {
    try {
      const saved = localStorage.getItem(PONDS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed[0];
      }
    } catch {
      // ignore
    }
    return null;
  });

  useEffect(() => {
    try {
      localStorage.setItem(PONDS_STORAGE_KEY, JSON.stringify(ponds));
    } catch {
      // ignore
    }
  }, [ponds]);

  const [filters, setFilters] = useState({
    start_date: "2020-01-01",
    end_date: "2020-12-31",
    max_cloud: 30,
  });
  const [debouncedFilters, setDebouncedFilters] = useState(filters);
  const [indexType, setIndexType] = useState("NDVI");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedFilters(filters);
    }, 450);
    return () => clearTimeout(timer);
  }, [filters]);

  const [timeseries, setTimeseries] = useState([]);
  const [loadingSeries, setLoadingSeries] = useState(false);
  const [backendError, setBackendError] = useState(null);
  const [importNotice, setImportNotice] = useState(null);

  const [compositeState, setCompositeState] = useState({
    loading: false,
    tileUrl: null,
    visParams: null,
    downloadUrl: null,
    emptyPeriod: false,
    status: null,
    error: null,
  });

  const [pondZonalResult, setPondZonalResult] = useState(null);
  const [loadingPondZonal, setLoadingPondZonal] = useState(false);
  const [pondZonalError, setPondZonalError] = useState(null);

  const [compareYears, setCompareYears] = useState([]);
  const [compareSeriesMap, setCompareSeriesMap] = useState({});
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [compareError, setCompareError] = useState(null);

  const seriesRequestSeq = useRef(0);

  const updateFilters = useCallback((patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    if (!activePond) {
      setTimeseries([]);
      setBackendError(null);
      return;
    }

    const reqId = ++seriesRequestSeq.current;
    setLoadingSeries(true);
    setBackendError(null);

    const payload =
      activePond.mode === "polygon" && activePond.geometry
        ? {
            geometry: activePond.geometry,
            start_date: debouncedFilters.start_date,
            end_date: debouncedFilters.end_date,
            max_cloud: Number(debouncedFilters.max_cloud),
            index_type: indexType,
          }
        : {
            point: activePond.centroid,
            start_date: debouncedFilters.start_date,
            end_date: debouncedFilters.end_date,
            max_cloud: Number(debouncedFilters.max_cloud),
            index_type: indexType,
          };

    cachedGetTimeseries(payload)
      .then((json) => {
        if (reqId !== seriesRequestSeq.current) return;
        if (!json?.success) {
          throw new Error(json?.error || "Failed to load satellite time series.");
        }
        setTimeseries(Array.isArray(json.data) ? json.data : []);
      })
      .catch((err) => {
        if (reqId !== seriesRequestSeq.current) return;
        setTimeseries([]);
        setBackendError(
          err instanceof Error ? err.message : "Google Earth Engine backend unavailable."
        );
      })
      .finally(() => {
        if (reqId === seriesRequestSeq.current) {
          setLoadingSeries(false);
        }
      });
  }, [activePond, debouncedFilters, indexType]);

  const activePondId = activePond?.id;
  useEffect(() => {
    setPondZonalResult(null);
    setPondZonalError(null);
    setCompareSeriesMap({});
    setCompositeState((prev) => ({
      ...prev,
      tileUrl: null,
      status: null,
      downloadUrl: null,
      error: null,
    }));
  }, [activePondId]);

  const seriesStats = useMemo(
    () => ({
      ndvi: computeRawSeriesStats(timeseries, "NDVI"),
      ndwi: computeRawSeriesStats(timeseries, "NDWI"),
      nsmi: computeRawSeriesStats(timeseries, "NSMI"),
    }),
    [timeseries]
  );

  const handleLoadComposite = useCallback(async () => {
    const samplingGeometry = buildCompositeSamplingGeometry(activePond);
    if (!samplingGeometry) return;

    setCompositeState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const json = await cachedGetComposite({
        geometry: samplingGeometry,
        start_date: filters.start_date,
        end_date: filters.end_date,
        max_cloud: Number(filters.max_cloud),
        index_type: indexType,
        scale: indexType === "NSMI" ? 20 : 10,
      });
      if (!json?.success) {
        throw new Error(json?.error || "Failed to load composite layer.");
      }
      setCompositeState({
        loading: false,
        tileUrl: json.empty_period ? null : resolveBackendUrl(json.tile_url),
        visParams: json.vis_params || null,
        downloadUrl: json.empty_period ? null : resolveBackendUrl(json.download_url),
        emptyPeriod: Boolean(json.empty_period),
        status: {
          index: json.index_type,
          dateRange: json.date_range,
          imageCount: json.image_count,
          totalSceneCount: json.total_scene_count ?? json.image_count,
          nativeResolutionM: json.native_resolution_m ?? (json.index_type === "NSMI" ? 20 : 10),
          stats: json.stats || null,
          isPointBuffer: activePond.mode !== "polygon",
        },
        error: null,
      });
    } catch (err) {
      setCompositeState({
        loading: false,
        tileUrl: null,
        visParams: null,
        downloadUrl: null,
        emptyPeriod: false,
        status: null,
        error: err instanceof Error ? err.message : "Composite layer request failed.",
      });
    }
  }, [activePond, filters, indexType]);

  const compositeDownloadHref = useMemo(() => {
    if (!activePond || compositeState.emptyPeriod || compositeState.error || backendError) {
      return null;
    }
    if (compositeState.downloadUrl) return compositeState.downloadUrl;
    if (!compositeState.tileUrl) return null;
    const geom = buildCompositeSamplingGeometry(activePond);
    if (!geom) return null;
    return getGeoTiffDownloadUrl({
      index: indexType,
      start_date: filters.start_date,
      end_date: filters.end_date,
      max_cloud: Number(filters.max_cloud),
      scale: indexType === "NSMI" ? 20 : 10,
      geometry: geom,
    });
  }, [activePond, compositeState, backendError, indexType, filters]);

  const handleRunPondZonal = useCallback(
    async (pondRadiusM = 35, ringBufferM = 200) => {
      if (!activePond) return;
      setLoadingPondZonal(true);
      setPondZonalError(null);
      try {
        const payload = {
          ...(activePond.mode === "polygon" && activePond.geometry
            ? { pond_geometry: activePond.geometry }
            : { point: activePond.centroid }),
          pond_radius_m: Number(pondRadiusM),
          buffer_m: Number(ringBufferM),
          start_date: filters.start_date,
          end_date: filters.end_date,
          max_cloud: Number(filters.max_cloud),
        };
        const json = await cachedAnalyzePond(payload);
        if (!json?.success) {
          throw new Error(json?.error || "Pond zonal analysis failed.");
        }
        setPondZonalResult(json);
      } catch (err) {
        setPondZonalResult(null);
        setPondZonalError(
          err instanceof Error ? err.message : "Pond zonal analysis unavailable."
        );
      } finally {
        setLoadingPondZonal(false);
      }
    },
    [activePond, filters]
  );

  const handleImportGeoJson = useCallback(async (file) => {
    try {
      setImportNotice(null);
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = parseGeoJsonToPonds(parsed, file.name);
      setPonds((prev) => [...imported, ...prev]);
      setActivePond(imported[0]);
      setImportNotice(
        `Loaded ${imported.length} AOI feature${imported.length > 1 ? "s" : ""} from ${file.name}`
      );
    } catch (err) {
      setImportNotice(err instanceof Error ? err.message : "Could not parse GeoJSON file.");
    }
  }, []);

  const handleSaveDrawnPond = useCallback((pond) => {
    setPonds((prev) => [pond, ...prev]);
    setActivePond(pond);
    setImportNotice(`Saved pond boundary "${pond.name}"`);
  }, []);

  const handleInspectMapPoint = useCallback((latlng) => {
    const ptPond = buildPondRecord({
      id: `point-${latlng.lat.toFixed(5)}-${latlng.lng.toFixed(5)}`,
      name: `Point ${latlng.lat.toFixed(4)}°N, ${latlng.lng.toFixed(4)}°E`,
      point: latlng,
      source: "map-click",
    });
    if (ptPond) {
      setActivePond(ptPond);
    }
  }, []);

  const handleRemovePond = useCallback(
    (id) => {
      setPonds((prev) => {
        const remaining = prev.filter((p) => p.id !== id);
        if (activePond?.id === id) {
          setActivePond(remaining[0] || null);
        }
        return remaining;
      });
    },
    [activePond?.id]
  );

  const handleExportToPhenology = useCallback(() => {
    if (!activePond || !Array.isArray(timeseries) || timeseries.length === 0) return;
    localStorage.setItem(
      "exported_phenology_data",
      JSON.stringify({
        data: timeseries,
        point: activePond.centroid,
        geometry: activePond.mode === "polygon" ? activePond.geometry : null,
        mode: activePond.mode,
        start_date: filters.start_date,
        end_date: filters.end_date,
        indexType,
        compareYears,
        compareSeriesMap,
        exportedAt: new Date().toISOString(),
      })
    );
    navigate("/phenology");
  }, [activePond, timeseries, filters, indexType, compareYears, compareSeriesMap, navigate]);

  const handleToggleCompareYear = useCallback(
    async (yr) => {
      const yearNum = Number(yr);
      if (compareYears.includes(yearNum)) {
        setCompareYears((prev) => prev.filter((y) => y !== yearNum));
        return;
      }
      setCompareYears((prev) => [...prev, yearNum]);
      if (!activePond || compareSeriesMap[yearNum]) return;

      const sDate = new Date(filters.start_date);
      const eDate = new Date(filters.end_date);
      const spanDays =
        !Number.isNaN(sDate.getTime()) && !Number.isNaN(eDate.getTime())
          ? (eDate.getTime() - sDate.getTime()) / 86400000
          : 365;
      const sYr = Number(filters.start_date.slice(0, 4));
      const eYr = Number(filters.end_date.slice(0, 4));
      const yrDelta = eYr > sYr ? eYr - sYr : 0;
      const winStart =
        spanDays <= 375 ? `${yearNum}-${filters.start_date.slice(5)}` : `${yearNum}-01-01`;
      const winEnd =
        spanDays <= 375
          ? `${yearNum + yrDelta}-${filters.end_date.slice(5)}`
          : `${yearNum}-12-31`;

      setLoadingCompare(true);
      setCompareError(null);
      try {
        const payload =
          activePond.mode === "polygon" && activePond.geometry
            ? {
                geometry: activePond.geometry,
                start_date: winStart,
                end_date: winEnd,
                max_cloud: Number(filters.max_cloud),
                index_type: indexType,
              }
            : {
                point: activePond.centroid,
                start_date: winStart,
                end_date: winEnd,
                max_cloud: Number(filters.max_cloud),
                index_type: indexType,
              };
        const json = await cachedGetTimeseries(payload);
        if (!json?.success) {
          throw new Error(json?.error || `Failed to load year ${yearNum}`);
        }
        setCompareSeriesMap((prev) => ({
          ...prev,
          [yearNum]: Array.isArray(json.data) ? json.data : [],
        }));
      } catch (err) {
        setCompareError(
          err instanceof Error ? err.message : `Failed to load comparison year ${yearNum}`
        );
      } finally {
        setLoadingCompare(false);
      }
    },
    [activePond, compareYears, compareSeriesMap, filters, indexType]
  );

  return (
    <div
      className="min-h-screen bg-[#f4f8f7] dark:bg-[#07111e] text-[#061b32] dark:text-[#e6f1f5] transition-colors duration-150"
      style={{ fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}
    >
      {/* Signature Jal Sanchay Top Navigation Bar */}
      <header className="no-print sticky top-0 z-50 bg-[#061b32] text-white border-b border-white/10">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-4 h-12 flex items-center justify-between gap-6">
          <Link
            to="/"
            className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: "Georgia, serif" }}
          >
            Jal Sanchay
          </Link>

          <nav
            aria-label="Platform sections"
            className="hidden lg:flex items-center gap-1 overflow-x-auto"
          >
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? "bg-[#bdeec8] text-[#061b32] font-semibold"
                      : "text-slate-200 hover:text-white hover:bg-white/10"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#bdeec8]" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#bce5e5]" />
                  <span>Dark</span>
                </>
              )}
            </button>

            <Link
              to={user ? "/dashboard" : "/login"}
              className="px-3 py-1 rounded-md bg-[#bdeec8] text-[#061b32] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              {user ? "Classic Dashboard" : "Sign In"}
            </Link>
          </div>
        </div>

        {/* Mobile/Tablet Section Navigation Row */}
        <div className="lg:hidden border-t border-white/10 px-3 py-1 flex items-center gap-1 overflow-x-auto bg-[#051629]">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? "bg-[#bdeec8] text-[#061b32] font-semibold"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Compact Workspace */}
      <main className="max-w-[1600px] w-full mx-auto px-3 sm:px-4 py-2.5 space-y-2.5">
        {/* Compact Single-Strip Impact Evaluation Workbench Controls */}
        <section
          aria-label="Satellite analysis controls"
          className="no-print rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1
                className="text-base font-bold text-[#061b32] dark:text-white m-0 leading-none"
                style={{ fontFamily: "Georgia, serif" }}
              >
                Impact Evaluation
              </h1>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-medium text-[#536878] dark:text-[#94b0c2] truncate">
                {activePond ? activePond.name : "No Active Pond"}
              </span>
              {importNotice && (
                <>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-[#0b4d78] dark:text-[#7dd3fc] font-medium truncate">
                    {importNotice}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              {compositeState.status && !compositeState.error && (
                <span
                  className={`inline-flex items-center gap-1 font-mono tabular-nums font-semibold ${
                    compositeState.emptyPeriod
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-[#059669] dark:text-[#34d399]"
                  }`}
                >
                  {compositeState.emptyPeriod ? (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {compositeState.emptyPeriod
                      ? `${compositeState.status.index} empty (0/${compositeState.status.totalSceneCount})`
                      : `${compositeState.status.index} · ${compositeState.status.imageCount}/${compositeState.status.totalSceneCount} scenes`}
                  </span>
                </span>
              )}

              {(loadingSeries || compositeState.loading || loadingPondZonal || loadingCompare) && (
                <span className="inline-flex items-center gap-1 text-[#0b4d78] dark:text-[#7dd3fc] font-medium">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Querying GEE...</span>
                </span>
              )}

              {backendError && !loadingSeries && (
                <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Backend Unavailable</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 pt-1.5 border-t border-slate-200 dark:border-[#1b324d]">
            <label className="text-xs flex items-center gap-1.5">
              <span className="text-[#536878] dark:text-[#94b0c2] font-medium">From</span>
              <input
                type="date"
                value={filters.start_date}
                onChange={(e) => updateFilters({ start_date: e.target.value })}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:border-[#0b4d78]"
              />
            </label>

            <label className="text-xs flex items-center gap-1.5">
              <span className="text-[#536878] dark:text-[#94b0c2] font-medium">To</span>
              <input
                type="date"
                value={filters.end_date}
                onChange={(e) => updateFilters({ end_date: e.target.value })}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:border-[#0b4d78]"
              />
            </label>

            <label className="text-xs flex items-center gap-1.5">
              <span className="text-[#536878] dark:text-[#94b0c2] font-medium">Cloud ≤</span>
              <input
                type="number"
                min="0"
                max="100"
                value={filters.max_cloud}
                onChange={(e) => updateFilters({ max_cloud: Number(e.target.value) })}
                className="w-16 px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:border-[#0b4d78]"
              />
            </label>

            <label className="text-xs flex items-center gap-1.5">
              <span className="text-[#536878] dark:text-[#94b0c2] font-medium">Layer</span>
              <select
                value={indexType}
                onChange={(e) => setIndexType(e.target.value)}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-medium text-xs cursor-pointer focus:outline-none focus:border-[#0b4d78]"
              >
                <option value="NDVI">NDVI (10m)</option>
                <option value="NDWI">NDWI (10m)</option>
                <option value="NSMI">NSMI (20m SWIR)</option>
                <option value="TRUE_COLOR">True Color (10m)</option>
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={handleLoadComposite}
                disabled={!activePond || compositeState.loading}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#0b4d78] dark:hover:bg-[#0284c7] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                {compositeState.loading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Layers className="w-3.5 h-3.5" />
                )}
                <span>{compositeState.loading ? "Loading..." : "Load Composite"}</span>
              </button>

              <input
                ref={importInputRef}
                type="file"
                accept=".json,.geojson,application/json,application/geo+json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportGeoJson(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] hover:border-[#0b4d78] text-[#061b32] dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#0b4d78] dark:text-[#7dd3fc]" />
                <span>Import .json</span>
              </button>

              {compositeDownloadHref && (
                <a
                  href={compositeDownloadHref}
                  download={`${indexType}_${filters.start_date}_to_${filters.end_date}.tif`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0b4d78] text-[#0b4d78] dark:text-[#7dd3fc] dark:border-[#38bdf8] hover:bg-[#0b4d78] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>GeoTIFF</span>
                </a>
              )}

              <button
                type="button"
                onClick={handleExportToPhenology}
                disabled={!activePond || timeseries.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#059669] hover:bg-[#047857] disabled:opacity-45 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                title="Export Sentinel-2 time-series data to Phenological Analysis"
              >
                <Sprout className="w-3.5 h-3.5" />
                <span>Phenology</span>
              </button>

              <button
                type="button"
                onClick={() => setAssistantOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  assistantOpen
                    ? "bg-[#061b32] text-white border-[#061b32] dark:bg-[#bdeec8] dark:text-[#061b32] dark:border-[#bdeec8]"
                    : "border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 hover:border-[#0b4d78]"
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Curve AI</span>
              </button>
            </div>
          </div>
        </section>

        {/* Smooth Tab Transition Workspace */}
        <div key={activeTab} className="animate-tabSwitch">
          <Suspense fallback={<SectionFallback />}>
            {activeTab === "overview" && (
              <DemoOverview
                activePond={activePond}
                ponds={ponds}
                onSelectPond={setActivePond}
                onInspectMapPoint={handleInspectMapPoint}
                onSaveDrawnPond={handleSaveDrawnPond}
                onImportGeoJson={handleImportGeoJson}
                timeseries={timeseries}
                seriesStats={seriesStats}
                compositeState={compositeState}
                filters={filters}
                loadingSeries={loadingSeries}
                backendError={backendError}
                pondZonalResult={pondZonalResult}
                loadingPondZonal={loadingPondZonal}
                pondZonalError={pondZonalError}
                onRunPondZonal={handleRunPondZonal}
                onNavigateTab={setActiveTab}
                onOpenAssistant={() => setAssistantOpen(true)}
              />
            )}

            {activeTab === "explorer" && (
              <DemoSatelliteExplorer
                activePond={activePond}
                filters={filters}
                indexType={indexType}
                onChangeIndexType={setIndexType}
                compositeState={compositeState}
                onLoadComposite={handleLoadComposite}
              />
            )}

            {activeTab === "ponds" && (
              <DemoFarmPonds
                ponds={ponds}
                activePond={activePond}
                onSelectPond={setActivePond}
                onRemovePond={handleRemovePond}
                onImportGeoJson={handleImportGeoJson}
                timeseries={timeseries}
                seriesStats={seriesStats}
                compositeTileUrl={compositeState.tileUrl}
                loadingSeries={loadingSeries}
                pondZonalResult={pondZonalResult}
                loadingPondZonal={loadingPondZonal}
                pondZonalError={pondZonalError}
                onRunPondZonal={handleRunPondZonal}
                onNavigateTab={setActiveTab}
                onExportPhenology={handleExportToPhenology}
              />
            )}

            {activeTab === "timeseries" && (
              <DemoTimeseries
                activePond={activePond}
                timeseries={timeseries}
                loadingSeries={loadingSeries}
                backendError={backendError}
                onExportPhenology={handleExportToPhenology}
              />
            )}

            {activeTab === "comparison" && (
              <DemoYearComparison
                activePond={activePond}
                filters={filters}
                timeseries={timeseries}
                compareYears={compareYears}
                compareSeriesMap={compareSeriesMap}
                loadingCompare={loadingCompare}
                compareError={compareError}
                onToggleCompareYear={handleToggleCompareYear}
                onClearCompareYears={() => setCompareYears([])}
              />
            )}

            {activeTab === "reports" && (
              <DemoReports
                activePond={activePond}
                filters={filters}
                timeseries={timeseries}
                seriesStats={seriesStats}
                compositeState={compositeState}
                pondZonalResult={pondZonalResult}
                compareYears={compareYears}
                compareSeriesMap={compareSeriesMap}
                backendError={backendError}
              />
            )}
          </Suspense>
        </div>
      </main>

      {/* Slide-over Curve Analyst AI Assistant */}
      <Suspense fallback={null}>
        {assistantOpen && (
          <DemoCurveAssistant
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            activePond={activePond}
            timeseries={timeseries}
            seriesStats={seriesStats}
            filters={filters}
            compareYears={compareYears}
            compareSeriesMap={compareSeriesMap}
          />
        )}
      </Suspense>

      {/* Compact Institutional Footer */}
      <footer className="no-print mt-4 bg-[#051b30] dark:bg-[#040b14] text-[#c4d6dc] border-t border-white/10">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="font-bold text-white"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Jal Sanchay
            </span>
            <span className="text-[#abc2cb]">
              · ISRO &amp; Siddhartha Academy of Higher Education
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[#abc2cb]">
            <Link to="/" className="hover:text-white transition-colors">
              Home
            </Link>
            <Link to="/dashboard" className="hover:text-white transition-colors">
              Classic Dashboard
            </Link>
            <Link to="/phenology" className="hover:text-white transition-colors">
              Phenological Analysis
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
