import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  MapContainer,
  TileLayer,
  Marker,
  Polygon,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Legend,
  Tooltip,
  Filler,
} from "chart.js";
import {
  ArrowLeft,
  Layers,
  Download,
  Sprout,
  FileJson,
  RefreshCw,
  MapPin,
  Bot,
  Send,
  BarChart3,
  CheckCircle2,
  PanelRightClose,
  PanelRightOpen,
  CalendarRange,
  AlertTriangle,
  Droplets,
} from "lucide-react";

import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import {
  buildYearComparisonCharts,
  computeRawSeriesStats,
  buildSeparateVisualSmoothedValues,
} from "../utils/timeseriesUtils";
import {
  getGeoTiffDownloadUrl,
  resolveBackendUrl,
  chatRag,
} from "../services/api";
import {
  cachedGetComposite,
  cachedGetTimeseries,
  cachedAnalyzePond,
} from "../utils/geeCache";

ChartJS.register(
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Legend,
  Tooltip,
  Filler
);

const customMarkerIcon = L.icon({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

const AOI_PRESETS = [
  { id: "east-godavari", label: "East Godavari Ponds", lat: 17.025, lng: 81.85 },
  { id: "delta-riparian", label: "Godavari Riparian", lat: 16.965, lng: 81.815 },
  { id: "anantapur", label: "Anantapur Basin", lat: 14.682, lng: 77.601 },
];

const COMPARE_PALETTE = ["#0b4d78", "#d97706", "#7c3aed", "#0891b2", "#dc2626"];

function MapClickHandler({ onPointClick }) {
  const map = useMapEvents({
    click(e) {
      map.flyTo(e.latlng, map.getZoom(), { duration: 0.4 });
      onPointClick(e.latlng);
    },
  });
  return null;
}

function MapInstanceBinder({ setMapRef }) {
  const map = useMapEvents({});
  useEffect(() => {
    setMapRef(map);
  }, [map, setMapRef]);
  return null;
}

function FormattedChatText({ text }) {
  const lines = String(text || "").split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-1" />;
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={idx} className="m-0 leading-relaxed">
            {parts.map((part, pIdx) =>
              part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
                <strong key={pIdx} className="font-semibold text-[#061b32]">
                  {part.slice(2, -2)}
                </strong>
              ) : (
                <React.Fragment key={pIdx}>{part}</React.Fragment>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

function makeBboxGeometry(lat, lng, delta = 0.05) {
  const minLng = Number((lng - delta).toFixed(5));
  const minLat = Number((lat - delta).toFixed(5));
  const maxLng = Number((lng + delta).toFixed(5));
  const maxLat = Number((lat + delta).toFixed(5));
  return {
    minLng,
    minLat,
    maxLng,
    maxLat,
    polygon: {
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
    },
  };
}

export default function ImpactEvaluationDemo() {
  const navigate = useNavigate();
  const jsonInputRef = useRef(null);
  const [mapInstance, setMapInstance] = useState(null);

  const [form, setForm] = useState({
    start_date: "2020-01-01",
    end_date: "2020-12-31",
    max_cloud: 30,
  });
  const [indexType, setIndexType] = useState("NDVI");
  const [selectedPoint, setSelectedPoint] = useState({ lat: 17.025, lng: 81.85 });
  const [geometry, setGeometry] = useState(() => makeBboxGeometry(17.025, 81.85).polygon);
  const [showAoi, setShowAoi] = useState(true);

  const [tileUrl, setTileUrl] = useState(null);
  const [visParams, setVisParams] = useState(null);
  const [compositeStatus, setCompositeStatus] = useState(null);
  const [loadingComposite, setLoadingComposite] = useState(false);
  const [compositeDownloadUrl, setCompositeDownloadUrl] = useState(null);
  const [backendError, setBackendError] = useState(null);

  const [timeseries, setTimeseries] = useState([]);
  const [loadingSeries, setLoadingSeries] = useState(false);
  const [analysisMode, setAnalysisMode] = useState("point");

  const [compareYears, setCompareYears] = useState([]);
  const [compareSeriesMap, setCompareSeriesMap] = useState({});
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [showSmoothed, setShowSmoothed] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState("metrics"); // 'metrics' | 'pond' | 'phenology' | 'chat'

  // Farm Pond & WorldCover zonal analysis state
  const [pondRadiusM, setPondRadiusM] = useState(35);
  const [ringBufferM, setRingBufferM] = useState(200);
  const [pondLoading, setPondLoading] = useState(false);
  const [pondResult, setPondResult] = useState(null);
  const [pondError, setPondError] = useState(null);

  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState([
    {
      role: "assistant",
      text: "Click any pixel on the map or ask about monthly NDVI, cropping intensity, anomalies, or pond water indices.",
    },
  ]);
  const [sendingChat, setSendingChat] = useState(false);

  const downloadUrl =
    compositeStatus?.emptyPeriod || backendError
      ? null
      : compositeDownloadUrl ||
        getGeoTiffDownloadUrl({
          index: indexType,
          start_date: form.start_date,
          end_date: form.end_date,
          max_cloud: Number(form.max_cloud),
          scale: indexType === "NSMI" ? 20 : 10,
          geometry,
        });

  const fetchCompareYearSeries = useCallback(
    async (pt, f, idx, yrs, modeOverride = "point", geomOverride = null) => {
      if ((!pt && !geomOverride) || !Array.isArray(yrs) || yrs.length === 0) return;
      const sDate = new Date(f.start_date);
      const eDate = new Date(f.end_date);
      const spanDays =
        !Number.isNaN(sDate.getTime()) && !Number.isNaN(eDate.getTime())
          ? (eDate.getTime() - sDate.getTime()) / 86400000
          : 365;
      const sYr = Number(f.start_date.slice(0, 4));
      const eYr = Number(f.end_date.slice(0, 4));
      const yrDelta = eYr > sYr ? eYr - sYr : 0;

      setLoadingCompare(true);
      try {
        const entries = await Promise.all(
          yrs.map(async (yr) => {
            const winStart = spanDays <= 375 ? `${yr}-${f.start_date.slice(5)}` : `${yr}-01-01`;
            const winEnd =
              spanDays <= 375 ? `${yr + yrDelta}-${f.end_date.slice(5)}` : `${yr}-12-31`;
            const payload =
              modeOverride === "polygon" && geomOverride
                ? {
                    geometry: geomOverride,
                    start_date: winStart,
                    end_date: winEnd,
                    max_cloud: Number(f.max_cloud),
                    index_type: idx,
                  }
                : {
                    point: pt,
                    start_date: winStart,
                    end_date: winEnd,
                    max_cloud: Number(f.max_cloud),
                    index_type: idx,
                  };
            const json = await cachedGetTimeseries(payload);
            return [yr, json.success ? json.data || [] : []];
          })
        );
        setCompareSeriesMap((prev) => {
          const next = { ...prev };
          for (const [yr, data] of entries) next[yr] = data;
          return next;
        });
      } catch (err) {
        setBackendError(err instanceof Error ? err.message : "Failed to load year comparison.");
      } finally {
        setLoadingCompare(false);
      }
    },
    []
  );

  const loadPointTimeseries = useCallback(
    async (pt, formOverride, indexOverride, explicitGeom = null) => {
      const f = formOverride || form;
      const idx = indexOverride || indexType;
      const nextMode = explicitGeom ? "polygon" : "point";
      setAnalysisMode(nextMode);
      setSelectedPoint(pt);
      const activeGeom = explicitGeom || makeBboxGeometry(pt.lat, pt.lng).polygon;
      setGeometry(activeGeom);
      setShowAoi(true);
      setCompositeDownloadUrl(null);
      setLoadingSeries(true);
      setBackendError(null);
      try {
        const json = await cachedGetTimeseries(
          explicitGeom
            ? {
                geometry: explicitGeom,
                start_date: f.start_date,
                end_date: f.end_date,
                max_cloud: Number(f.max_cloud),
                index_type: idx,
              }
            : {
                point: pt,
                start_date: f.start_date,
                end_date: f.end_date,
                max_cloud: Number(f.max_cloud),
                index_type: idx,
              }
        );
        if (!json.success) {
          throw new Error(json.error || "Timeseries load failed");
        }
        setTimeseries(json.data || []);
        setCompareSeriesMap({});
        if (compareYears.length > 0) {
          fetchCompareYearSeries(pt, f, idx, compareYears, nextMode, activeGeom);
        }
      } catch (err) {
        setTimeseries([]);
        setBackendError(err instanceof Error ? err.message : "GEE backend unavailable.");
      } finally {
        setLoadingSeries(false);
      }
    },
    [form, indexType, compareYears, fetchCompareYearSeries]
  );

  useEffect(() => {
    loadPointTimeseries({ lat: 17.025, lng: 81.85 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLoadComposite = async (idxOverride, formOverride) => {
    const idx = idxOverride || indexType;
    const f = formOverride || form;
    setLoadingComposite(true);
    setBackendError(null);
    try {
      const [json] = await Promise.all([
        cachedGetComposite({
          geometry,
          start_date: f.start_date,
          end_date: f.end_date,
          max_cloud: Number(f.max_cloud),
          index_type: idx,
          scale: idx === "NSMI" ? 20 : 10,
        }),
        loadPointTimeseries(selectedPoint, f, idx, analysisMode === "polygon" ? geometry : null),
      ]);
      if (!json.success) {
        throw new Error(json.error || "Composite load failed");
      }
      setTileUrl(json.empty_period ? null : json.tile_url);
      setVisParams(json.vis_params || null);
      setCompositeDownloadUrl(json.empty_period ? null : resolveBackendUrl(json.download_url));
      setCompositeStatus({
        index: json.index_type,
        dateRange: json.date_range,
        imageCount: json.image_count,
        totalSceneCount: json.total_scene_count ?? json.image_count,
        emptyPeriod: Boolean(json.empty_period),
        nativeResolutionM: json.native_resolution_m ?? (json.index_type === "NSMI" ? 20 : 10),
        stats: json.stats || null,
      });
    } catch (err) {
      setTileUrl(null);
      setCompositeStatus(null);
      setCompositeDownloadUrl(null);
      setBackendError(err instanceof Error ? err.message : "GEE backend unavailable.");
    } finally {
      setLoadingComposite(false);
    }
  };

  const applyTimePreset = async (start_date, end_date) => {
    const nextForm = { ...form, start_date, end_date };
    setForm(nextForm);
    if (tileUrl) {
      await handleLoadComposite(indexType, nextForm);
    } else {
      await loadPointTimeseries(selectedPoint, nextForm, indexType, analysisMode === "polygon" ? geometry : null);
    }
  };

  const handleSelectPresetAoi = async (preset) => {
    const pt = { lat: preset.lat, lng: preset.lng };
    if (mapInstance) {
      mapInstance.flyTo([pt.lat, pt.lng], 12, { duration: 0.6 });
    }
    await loadPointTimeseries(pt);
  };

  const handleImportJson = async (file) => {
    try {
      const parsed = JSON.parse(await file.text());
      const polyGeom =
        parsed?.type === "Polygon"
          ? parsed
          : parsed?.geometry?.type === "Polygon"
            ? parsed.geometry
            : parsed?.features?.[0]?.geometry?.type === "Polygon"
              ? parsed.features[0].geometry
              : null;

      if (polyGeom && Array.isArray(polyGeom.coordinates?.[0]) && polyGeom.coordinates[0].length > 0) {
        const ring = polyGeom.coordinates[0];
        const sumLng = ring.reduce((s, c) => s + Number(c[0]), 0);
        const sumLat = ring.reduce((s, c) => s + Number(c[1]), 0);
        const centroid = { lat: sumLat / ring.length, lng: sumLng / ring.length };
        if (mapInstance) mapInstance.flyTo([centroid.lat, centroid.lng], 14, { duration: 0.6 });
        await loadPointTimeseries(centroid, form, indexType, polyGeom);
        return;
      }

      const coords = parsed?.coordinates;
      let pt = null;
      if (Array.isArray(coords) && coords.length >= 2) {
        pt = { lat: Number(coords[1]), lng: Number(coords[0]) };
      } else if (parsed?.lat != null && parsed?.lng != null) {
        pt = { lat: Number(parsed.lat), lng: Number(parsed.lng) };
      }
      if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
        if (mapInstance) mapInstance.flyTo([pt.lat, pt.lng], 13, { duration: 0.6 });
        await loadPointTimeseries(pt);
      }
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : "Could not parse uploaded GeoJSON.");
    }
  };

  const handleAnalyzePond = async () => {
    setPondLoading(true);
    setPondError(null);
    try {
      const payload = {
        ...(analysisMode === "polygon" && geometry
          ? { pond_geometry: geometry }
          : { point: selectedPoint }),
        pond_radius_m: Number(pondRadiusM),
        buffer_m: Number(ringBufferM),
        start_date: form.start_date,
        end_date: form.end_date,
        max_cloud: Number(form.max_cloud),
      };
      const json = await cachedAnalyzePond(payload);
      if (!json.success) {
        throw new Error(json.error || "Pond analysis failed");
      }
      setPondResult(json);
    } catch (err) {
      setPondResult(null);
      setPondError(err instanceof Error ? err.message : "Pond zonal analysis failed.");
    } finally {
      setPondLoading(false);
    }
  };

  const toggleCompareYear = async (yr) => {
    if (compareYears.includes(yr)) {
      setCompareYears((prev) => prev.filter((y) => y !== yr));
      return;
    }
    setCompareYears((prev) => [...prev, yr]);
    if (!compareSeriesMap[yr]) {
      await fetchCompareYearSeries(
        selectedPoint,
        form,
        indexType,
        [yr],
        analysisMode,
        analysisMode === "polygon" ? geometry : null
      );
    }
  };

  const handleExportToPhenology = () => {
    localStorage.setItem(
      "exported_phenology_data",
      JSON.stringify({
        data: timeseries,
        point: selectedPoint,
        geometry: analysisMode === "polygon" ? geometry : null,
        mode: analysisMode,
        start_date: form.start_date,
        end_date: form.end_date,
        indexType,
        compareYears,
        compareSeriesMap,
        exportedAt: new Date().toISOString(),
      })
    );
    navigate("/phenology");
  };

  const handleSendChat = async (customPrompt) => {
    const q = (customPrompt || chatInput).trim();
    if (!q || sendingChat) return;
    setChatMessages((prev) => [...prev, { role: "user", text: q }]);
    if (!customPrompt) setChatInput("");
    setSendingChat(true);
    try {
      const json = await chatRag({
        question: q,
        context: {
          curve: timeseries,
          location: selectedPoint,
          compareYears,
          compareSeries: compareSeriesMap,
          history: chatMessages.slice(-6),
        },
      });
      setChatMessages((prev) => [
        ...prev,
        { role: "assistant", text: json.answer || "No answer returned." },
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        { role: "assistant", text: err instanceof Error ? err.message : "Chat error." },
      ]);
    } finally {
      setSendingChat(false);
    }
  };

  const pointStats = useMemo(() => {
    if (!timeseries.length) return null;
    const ndviRaw = computeRawSeriesStats(timeseries, "NDVI");
    const ndwiRaw = computeRawSeriesStats(timeseries, "NDWI");
    const nsmiRaw = computeRawSeriesStats(timeseries, "NSMI");
    const validNdviPts = timeseries.filter((p) => typeof p?.NDVI === "number" && Number.isFinite(p.NDVI));
    if (!validNdviPts.length) {
      return {
        meanNdvi: "--",
        medianNdvi: "--",
        minNdvi: "--",
        maxNdvi: "--",
        meanNdwi: "--",
        meanNsmi: "--",
        peakNdvi: "--",
        peakDate: "--",
        lowNdvi: "--",
        lowDate: "--",
        validCount: 0,
        totalCount: timeseries.length,
        maskedCount: timeseries.length,
      };
    }
    const peakPt = validNdviPts.reduce((best, p) => (p.NDVI > best.NDVI ? p : best), validNdviPts[0]);
    const lowPt = validNdviPts.reduce((low, p) => (p.NDVI < low.NDVI ? p : low), validNdviPts[0]);
    return {
      meanNdvi: ndviRaw.mean != null ? ndviRaw.mean.toFixed(4) : "--",
      medianNdvi: ndviRaw.median != null ? ndviRaw.median.toFixed(4) : "--",
      minNdvi: ndviRaw.min != null ? ndviRaw.min.toFixed(4) : "--",
      maxNdvi: ndviRaw.max != null ? ndviRaw.max.toFixed(4) : "--",
      meanNdwi: ndwiRaw.mean != null ? ndwiRaw.mean.toFixed(4) : "--",
      meanNsmi: nsmiRaw.mean != null ? nsmiRaw.mean.toFixed(4) : "--",
      peakNdvi: peakPt.NDVI.toFixed(4),
      peakDate: peakPt.date,
      lowNdvi: lowPt.NDVI.toFixed(4),
      lowDate: lowPt.date,
      validCount: ndviRaw.observation_count,
      totalCount: ndviRaw.total_observation_count,
      maskedCount: ndviRaw.missing_count,
    };
  }, [timeseries]);

  // Quick local cycle count preview (only on raw valid observations)
  const previewCycles = useMemo(() => {
    const validPts = timeseries.filter((p) => typeof p?.NDVI === "number" && Number.isFinite(p.NDVI));
    if (validPts.length < 7) return [];
    const peaks = [];
    for (let i = 2; i < validPts.length - 2; i++) {
      const v = validPts[i].NDVI;
      if (
        v >= validPts[i - 1].NDVI &&
        v > validPts[i + 1].NDVI &&
        v >= validPts[i - 2].NDVI &&
        v > validPts[i + 2].NDVI &&
        v > 0.35
      ) {
        if (!peaks.length || i - peaks[peaks.length - 1].idx >= 6) {
          peaks.push({ idx: i, date: validPts[i].date, val: v });
        }
      }
    }
    return peaks;
  }, [timeseries]);

  const polygonPositions = useMemo(() => {
    const ring = geometry?.coordinates?.[0];
    if (!Array.isArray(ring)) return null;
    return ring.map(([lng, lat]) => [lat, lng]);
  }, [geometry]);

  const demoBaselineLabel = useMemo(() => {
    const s = form.start_date.slice(0, 4);
    const e = form.end_date.slice(0, 4);
    return e !== s ? `${s}–${e}` : s;
  }, [form.start_date, form.end_date]);

  const alignedComparison = useMemo(
    () =>
      buildYearComparisonCharts({
        baselineSeries: timeseries,
        compareYears,
        compareSeriesMap,
        baselineLabel: demoBaselineLabel,
        valueKey: "NDVI",
      }),
    [timeseries, compareYears, compareSeriesMap, demoBaselineLabel]
  );

  const smoothedVisual = useMemo(
    () => (showSmoothed && !alignedComparison.isSeasonalProjection ? buildSeparateVisualSmoothedValues(timeseries, "NDVI") : []),
    [showSmoothed, alignedComparison.isSeasonalProjection, timeseries]
  );

  const suggestedYears = [2016, 2018, 2021, 2023, 2025];

  return (
    <div
      className="min-h-screen w-full flex flex-col bg-[#f4f8f7] text-[#061b32] overflow-x-hidden"
      style={{ fontFamily: "'Plus Jakarta Sans', Arial, sans-serif" }}
    >
      {/* Top Contextual Bar */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b4d78] hover:text-[#061b32] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Classic View</span>
          </Link>
          <span aria-hidden="true" className="text-slate-300">
            /
          </span>
          <h1
            className="text-base sm:text-lg font-bold text-[#061b32] m-0 truncate"
            style={{ fontFamily: "Georgia, serif" }}
          >
            Impact Evaluation · Workspace Demo
          </h1>
        </div>

        {/* AOI Quick Jump Presets */}
        <div className="hidden lg:flex items-center gap-1 bg-[#f4f8f7] border border-slate-200 rounded-lg p-1">
          {AOI_PRESETS.map((p) => {
            const active =
              Math.abs(selectedPoint.lat - p.lat) < 0.005 &&
              Math.abs(selectedPoint.lng - p.lng) < 0.005;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPresetAoi(p)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? "bg-white text-[#061b32] shadow-xs font-semibold"
                    : "text-[#536878] hover:text-[#061b32]"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] text-xs font-semibold text-[#061b32] transition-colors cursor-pointer whitespace-nowrap"
          >
            {drawerOpen ? (
              <PanelRightClose className="w-3.5 h-3.5 text-[#0b4d78]" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5 text-[#0b4d78]" />
            )}
            <span className="hidden sm:inline">{drawerOpen ? "Hide Panel" : "Show Panel"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportToPhenology}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sprout className="w-3.5 h-3.5" />
            <span>Export to Phenology</span>
          </button>
        </div>
      </header>

      {/* Main 3-Zone Spatial Workbench */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-[max(680px,calc(100vh-56px))]">
        {/* Left Control Rail */}
        <aside className="w-full lg:w-[300px] bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-4 overflow-y-auto shrink-0 space-y-5">
          {/* Date Window + Multi-Year Presets */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#061b32]">Temporal Window</span>
              <CalendarRange className="w-3.5 h-3.5 text-[#536878]" />
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {[
                { label: "1Y (2020)", s: "2020-01-01", e: "2020-12-31" },
                { label: "3Y Cycle", s: "2020-01-01", e: "2022-12-31" },
                { label: "2015–2025 Span", s: "2015-01-01", e: "2025-12-31" },
              ].map((win) => {
                const active = form.start_date === win.s && form.end_date === win.e;
                return (
                  <button
                    key={win.label}
                    type="button"
                    onClick={() => applyTimePreset(win.s, win.e)}
                    className={`px-2 py-1.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                      active
                        ? "bg-[#061b32] text-white border-[#061b32]"
                        : "bg-[#f4f8f7] text-[#536878] border-slate-200 hover:border-[#0b4d78] hover:text-[#061b32]"
                    }`}
                  >
                    {win.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#536878] mb-1">Start</label>
                <input
                  type="date"
                  value={form.start_date}
                  onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#536878] mb-1">End</label>
                <input
                  type="date"
                  value={form.end_date}
                  onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono tabular-nums bg-white"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-[#536878] mb-1">
                <span>Cloud Mask Threshold</span>
                <span className="font-mono tabular-nums font-semibold text-[#061b32]">
                  {form.max_cloud}%
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="80"
                value={form.max_cloud}
                onChange={(e) => setForm({ ...form, max_cloud: Number(e.target.value) })}
                className="w-full accent-[#0b4d78] cursor-pointer"
              />
            </div>
          </div>

          <hr className="border-slate-200 m-0" />

          {/* Spectral Index Segmented Selector & Composite Actions */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[#061b32]">Spectral Layer</div>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { id: "NDVI", label: "NDVI Vegetation" },
                { id: "NDWI", label: "NDWI Water" },
                { id: "NSMI", label: "NSMI Moisture" },
                { id: "TRUE_COLOR", label: "True Color" },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setIndexType(item.id)}
                  className={`px-2.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer text-left ${
                    indexType === item.id
                      ? "bg-[#061b32] text-white border-[#061b32]"
                      : "bg-white text-[#536878] border-slate-200 hover:border-[#0b4d78] hover:text-[#061b32]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => handleLoadComposite()}
              disabled={loadingComposite}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0b4d78] hover:bg-[#061b32] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {loadingComposite ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Layers className="w-3.5 h-3.5" />
              )}
              <span>{loadingComposite ? "Rendering Composite..." : "Load Composite"}</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,.geojson,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportJson(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] text-xs font-semibold text-[#061b32] transition-colors cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5 text-[#0b4d78]" />
                <span>Import .json</span>
              </button>

              {downloadUrl && (
                <a
                  href={downloadUrl}
                  download={`${indexType}_${form.start_date}_to_${form.end_date}.tif`}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:border-[#0b4d78] text-xs font-semibold text-[#061b32] transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#0b4d78]" />
                  <span>GeoTIFF</span>
                </a>
              )}
            </div>
          </div>

          {/* Composite Status & Resolution Metadata */}
          {compositeStatus && (
            <>
              <hr className="border-slate-200 m-0" />
              <div className="space-y-2.5 text-xs">
                <div
                  className={`flex items-start gap-2 font-medium ${
                    compositeStatus.emptyPeriod ? "text-amber-700" : "text-[#059669]"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div>
                      {compositeStatus.emptyPeriod
                        ? `${compositeStatus.index} Empty Period (0/${compositeStatus.totalSceneCount ?? 0} scenes)`
                        : `${compositeStatus.index} Median (${compositeStatus.nativeResolutionM}m) · ${compositeStatus.imageCount}/${compositeStatus.totalSceneCount ?? compositeStatus.imageCount} scenes`}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#536878]">
                      {compositeStatus.dateRange}
                    </div>
                    {compositeStatus.stats?.mean != null && (
                      <div className="text-[11px] font-mono tabular-nums text-[#061b32] mt-1">
                        AOI Med {compositeStatus.stats.median} · {compositeStatus.stats.valid_pixel_count} px
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </aside>

        {/* Center Full-Bleed Map Viewport */}
        <main className="flex-1 relative min-w-0 min-h-[340px]">
          <MapContainer
            center={[selectedPoint.lat, selectedPoint.lng]}
            zoom={11}
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer
              attribution="&copy; Esri — Imagery"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            />
            {tileUrl && <TileLayer url={tileUrl} opacity={0.8} />}
            {showAoi && polygonPositions && (
              <Polygon
                positions={polygonPositions}
                pathOptions={{
                  color: "#0b4d78",
                  weight: 2,
                  fillColor: "#059669",
                  fillOpacity: 0.08,
                  dashArray: "5, 5",
                }}
              />
            )}
            <Marker
              position={[selectedPoint.lat, selectedPoint.lng]}
              icon={customMarkerIcon}
            />
            <MapInstanceBinder setMapRef={setMapInstance} />
            <MapClickHandler onPointClick={(pt) => loadPointTimeseries(pt)} />
          </MapContainer>

          {/* Calibrated Spectral Legend Overlay */}
          {tileUrl && visParams && Array.isArray(visParams.palette) && (
            <div
              className="bg-white/95 backdrop-blur-xs border border-slate-200 rounded-lg px-3.5 py-2.5 shadow-md"
              style={{
                position: "absolute",
                left: "16px",
                bottom: "18px",
                zIndex: 900,
                minWidth: "230px",
              }}
            >
              <div className="flex items-center justify-between gap-3 text-[11px] font-semibold text-[#061b32] mb-1.5">
                <span>{compositeStatus?.index || indexType} Scale</span>
                <span className="font-mono tabular-nums text-[#536878]">
                  {visParams.min} .. {visParams.max}
                </span>
              </div>
              <div
                className="h-2.5 w-full rounded-sm border border-slate-200"
                style={{
                  background: `linear-gradient(to right, ${visParams.palette.join(", ")})`,
                }}
              />
              <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#536878] mt-1">
                <span>{visParams.min}</span>
                <span>{((Number(visParams.min) + Number(visParams.max)) / 2).toFixed(2)}</span>
                <span>{visParams.max}</span>
              </div>
            </div>
          )}
          {/* Honest Backend Error Banner */}
          {backendError && (
            <div
              className="bg-red-50/95 border border-red-300 text-red-900 rounded-lg px-3.5 py-2.5 shadow-md text-xs max-w-sm"
              style={{ position: "absolute", left: "16px", top: "14px", zIndex: 900 }}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>GEE Backend Unavailable</span>
              </div>
              <p className="m-0 mt-1 text-[11px] leading-snug">{backendError}</p>
            </div>
          )}
        </main>

        {/* Right Docked Point Intelligence Drawer */}
        {drawerOpen && (
          <aside className="w-full lg:w-[410px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col min-h-0 shrink-0 animate-tabSwitch">
            {/* Point Header & Drawer Tabs */}
            <div className="px-4 py-3 border-b border-slate-200 bg-[#f4f8f7] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-4 h-4 text-[#0b4d78] shrink-0" />
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#061b32] truncate">
                    {selectedPoint.lat.toFixed(4)}°N, {selectedPoint.lng.toFixed(4)}°E ({analysisMode})
                  </span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#536878]">
                  {loadingSeries ? "Loading..." : `${timeseries.length} scenes`}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1 bg-white p-1 rounded-lg border border-slate-200">
                {[
                  { id: "metrics", label: "Metrics" },
                  { id: "pond", label: "Pond / LC" },
                  { id: "phenology", label: "SOS/POS" },
                  { id: "chat", label: "AI Chat" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDrawerTab(t.id)}
                    className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold transition-all duration-200 cursor-pointer ${
                      drawerTab === t.id
                        ? "bg-[#061b32] text-white shadow-xs"
                        : "text-[#536878] hover:text-[#061b32]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab 1: Metrics & Multi-Year Comparison */}
            {drawerTab === "metrics" && (
              <div key="metrics" className="flex-1 overflow-y-auto p-4 space-y-4 animate-tabSwitch">
                {backendError && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800">
                    {backendError}
                  </div>
                )}
                {pointStats && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-2.5">
                        <div className="text-[11px] text-[#536878]">Mean NDVI</div>
                        <div className="text-base font-bold font-mono tabular-nums text-[#059669] mt-0.5">
                          {pointStats.meanNdvi}
                        </div>
                      </div>
                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-2.5">
                        <div className="text-[11px] text-[#536878]">Median NDVI</div>
                        <div className="text-base font-bold font-mono tabular-nums text-[#0b4d78] mt-0.5">
                          {pointStats.medianNdvi}
                        </div>
                      </div>
                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-2.5">
                        <div className="text-[11px] text-[#536878]">Valid Obs</div>
                        <div className="text-base font-bold font-mono tabular-nums text-[#061b32] mt-0.5">
                          {pointStats.validCount}/{pointStats.totalCount}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                      <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-sans text-[#536878] block text-[10px]">Min / Max</span>
                        <strong className="text-[#061b32]">{pointStats.minNdvi}..{pointStats.maxNdvi}</strong>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-sans text-[#536878] block text-[10px]">NSMI / NDWI</span>
                        <strong className="text-[#0b4d78]">{pointStats.meanNsmi} / {pointStats.meanNdwi}</strong>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-sans text-[#536878] block text-[10px]">Masked Gaps</span>
                        <strong className="text-amber-700">{pointStats.maskedCount}</strong>
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#061b32]">Time Series (Raw Gaps Preserved)</span>
                    <div className="flex items-center gap-2">
                      {loadingCompare && (
                        <span className="text-[11px] text-[#0b4d78]">Syncing...</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowSmoothed((s) => !s)}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer transition-colors ${
                          showSmoothed
                            ? "bg-[#0284c7] text-white border-[#0284c7]"
                            : "bg-white text-[#536878] border-slate-200 hover:border-[#0284c7]"
                        }`}
                      >
                        {showSmoothed ? "SG Visual: On" : "+ SG Visual"}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {suggestedYears.map((yr) => {
                      const active = compareYears.includes(yr);
                      return (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => toggleCompareYear(yr)}
                          className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums font-semibold border cursor-pointer transition-colors ${
                            active
                              ? "bg-[#061b32] text-white border-[#061b32]"
                              : "bg-white text-[#536878] border-slate-200 hover:border-[#0b4d78]"
                          }`}
                        >
                          {yr}
                        </button>
                      );
                    })}
                  </div>

                  {alignedComparison.axisNote && (
                    <div className="text-[10px] text-[#0b4d78] font-medium">
                      {alignedComparison.axisNote}
                    </div>
                  )}

                  <div className="h-[205px] border border-slate-200 rounded-lg p-2.5 bg-white">
                    {alignedComparison.shortLabels.length > 0 ? (
                      <Line
                        data={{
                          labels: alignedComparison.shortLabels,
                          datasets: [
                            {
                              label: alignedComparison.isSeasonalProjection
                                ? alignedComparison.baselineLegend
                                : `${alignedComparison.baselineLegend} (Raw)`,
                              data: alignedComparison.baselineValues,
                              borderColor: "#059669",
                              borderWidth: 2,
                              tension: 0.12,
                              spanGaps: false,
                              pointRadius: 1.5,
                            },
                            ...(showSmoothed && smoothedVisual.length > 0
                              ? [
                                  {
                                    label: "SG Smoothed (Visual)",
                                    data: smoothedVisual,
                                    borderColor: "#0284c7",
                                    borderWidth: 2,
                                    tension: 0.4,
                                    spanGaps: true,
                                    pointRadius: 0,
                                  },
                                ]
                              : []),
                            ...alignedComparison.compareCurves.map((c, idx) => ({
                              label: `${c.year} NDVI`,
                              data: c.values,
                              borderColor: COMPARE_PALETTE[idx % COMPARE_PALETTE.length],
                              borderWidth: 1.75,
                              borderDash: [4, 3],
                              tension: 0.35,
                              spanGaps: false,
                              pointRadius: 0,
                            })),
                          ],
                        }}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          animation: false,
                          plugins: {
                            legend: {
                              display: true,
                              labels: { font: { size: 10 }, boxWidth: 8 },
                            },
                          },
                          scales: {
                            x: { ticks: { font: { size: 9 }, maxTicksLimit: 7 } },
                            y: { ticks: { font: { size: 9 } }, grace: "10%" },
                          },
                        }}
                      />
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        Loading curve...
                      </div>
                    )}
                  </div>

                  {alignedComparison.diffCurves.length > 0 && (
                    <div className="space-y-1.5 pt-1 animate-tabSwitch">
                      <div className="text-xs font-semibold text-[#061b32]">
                        NDVI Difference Overlay (ΔNDVI)
                      </div>
                      <div className="h-[155px] border border-slate-200 rounded-lg p-2.5 bg-white">
                        <Line
                          data={{
                            labels: alignedComparison.shortLabels,
                            datasets: [
                              ...alignedComparison.diffCurves.map((c, idx) => ({
                                label: `ΔNDVI (${c.year} − ${alignedComparison.isSeasonalProjection ? "Avg" : demoBaselineLabel})`,
                                data: c.values,
                                borderColor: COMPARE_PALETTE[idx % COMPARE_PALETTE.length],
                                backgroundColor:
                                  idx === 0 ? "rgba(5, 150, 105, 0.12)" : "transparent",
                                borderWidth: 1.75,
                                fill: idx === 0,
                                tension: 0.35,
                                spanGaps: true,
                                pointRadius: 0,
                              })),
                              {
                                label: "Zero (0.00)",
                                data: Array(alignedComparison.shortLabels.length).fill(0),
                                borderColor: "#94a3b8",
                                borderWidth: 1,
                                borderDash: [3, 3],
                                pointRadius: 0,
                              },
                            ],
                          }}
                          options={{
                            responsive: true,
                            maintainAspectRatio: false,
                            animation: false,
                            plugins: {
                              legend: {
                                display: true,
                                labels: { font: { size: 9 }, boxWidth: 8 },
                              },
                            },
                            scales: {
                              x: { ticks: { font: { size: 9 }, maxTicksLimit: 7 } },
                              y: { ticks: { font: { size: 9 } }, grace: "12%" },
                            },
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {alignedComparison.perYearStats && alignedComparison.perYearStats.length > 1 && (
                    <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-2.5 space-y-1 text-[11px] font-mono tabular-nums">
                      <div className="font-sans font-semibold text-[#061b32]">
                        Per-Year Raw Mean · Valid/Total (Gaps)
                      </div>
                      {alignedComparison.perYearStats.map((r) => (
                        <div key={r.label} className="flex justify-between">
                          <span className="font-semibold text-[#061b32]">{r.label}</span>
                          <span className="text-[#536878]">
                            {r.mean != null ? r.mean.toFixed(4) : "--"} · {r.observation_count}/
                            {r.total_observation_count} ({r.missing_count} gaps)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {pointStats && (
                  <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3 text-xs space-y-1 font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[#536878] font-sans">Peak Canopy:</span>
                      <span className="font-semibold text-[#061b32]">
                        {pointStats.peakNdvi} ({pointStats.peakDate})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#536878] font-sans">Lowest Cover:</span>
                      <span className="font-semibold text-[#061b32]">
                        {pointStats.lowNdvi} ({pointStats.lowDate})
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab: Farm Pond Core vs Surrounding Ring & ESA WorldCover */}
            {drawerTab === "pond" && (
              <div key="pond" className="flex-1 overflow-y-auto p-4 space-y-3.5 animate-tabSwitch">
                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#061b32]">
                    <Droplets className="w-4 h-4 text-[#0284c7]" />
                    <span>Farm Pond Core &amp; Surrounding Buffer Analysis</span>
                  </div>
                  <p className="text-[11px] text-[#536878] m-0 leading-snug">
                    Queries Earth Engine Sentinel-2 zonal medians (pond water core vs surrounding
                    agricultural ring), seasonal surface water persistence (NDWI &gt; 0 &amp; SCL=6),
                    and ESA WorldCover v200 land cover.
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-semibold text-[#536878] mb-1">
                        Pond Core Radius (m)
                      </label>
                      <input
                        type="number"
                        min="15"
                        max="500"
                        value={pondRadiusM}
                        onChange={(e) => setPondRadiusM(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-[#536878] mb-1">
                        Agri Ring Buffer (m)
                      </label>
                      <input
                        type="number"
                        min="50"
                        max="2000"
                        value={ringBufferM}
                        onChange={(e) => setRingBufferM(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleAnalyzePond}
                    disabled={pondLoading}
                    className="w-full py-2 px-3 rounded-lg bg-[#0b4d78] hover:bg-[#061b32] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pondLoading ? "animate-spin" : ""}`} />
                    <span>{pondLoading ? "Querying GEE Pond Zones..." : "Analyze Farm Pond & WorldCover"}</span>
                  </button>
                </div>

                {pondError && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800">
                    {pondError}
                  </div>
                )}

                {pondResult && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                        <div className="font-sans text-[11px] font-semibold text-[#0284c7]">
                          Pond Water Core
                        </div>
                        <div>Water Persist: <strong>{pondResult.pond_zone?.water_persistence_pct ?? "--"}%</strong></div>
                        <div>NDWI: <strong>{pondResult.pond_zone?.NDWI ?? "--"}</strong></div>
                        <div>NDVI: <strong>{pondResult.pond_zone?.NDVI ?? "--"}</strong></div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                        <div className="font-sans text-[11px] font-semibold text-[#059669]">
                          Surrounding Ring
                        </div>
                        <div>Obs: <strong>{pondResult.surrounding_agriculture_zone?.observation_count ?? 0}</strong></div>
                        <div>NDVI: <strong>{pondResult.surrounding_agriculture_zone?.NDVI ?? "--"}</strong></div>
                        <div>NSMI (20m): <strong>{pondResult.surrounding_agriculture_zone?.NSMI ?? "--"}</strong></div>
                      </div>
                    </div>

                    {pondResult.landcover_esa_worldcover && (
                      <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3 space-y-1.5">
                        <div className="font-semibold text-[#061b32]">
                          ESA WorldCover v200 ({pondResult.landcover_esa_worldcover.dataset})
                        </div>
                        {Object.entries(pondResult.landcover_esa_worldcover.classes || {}).map(
                          ([clsName, info]) => (
                            <div key={clsName} className="flex justify-between font-mono text-[11px]">
                              <span className="font-sans text-[#536878]">{clsName}</span>
                              <strong className="text-[#061b32]">
                                {typeof info === "object" && info !== null ? info.pct : info}%
                              </strong>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Quick Phenology Cycle Preview */}
            {drawerTab === "phenology" && (
              <div key="phenology" className="flex-1 overflow-y-auto p-4 space-y-4 animate-tabSwitch">
                <div className="bg-[#f4f8f7] border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#061b32]">
                      Crop Peaks Detected
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-[#059669]">
                      {previewCycles.length}
                    </span>
                  </div>
                  <p className="text-xs text-[#536878] m-0 leading-relaxed">
                    Export this selected time series to compute Savitzky-Golay smoothing,
                    start-to-end SOS/POS/EOS progression shifts, AUC biomass, and interactive AI
                    SDG evaluation.
                  </p>
                </div>

                {previewCycles.length > 0 && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs font-mono tabular-nums border-collapse">
                      <thead>
                        <tr className="bg-[#f4f8f7] border-b border-slate-200 text-[#536878]">
                          <th className="text-left py-2 px-3 font-sans font-semibold">#</th>
                          <th className="text-left py-2 px-3 font-sans font-semibold">POS Date</th>
                          <th className="text-right py-2 px-3 font-sans font-semibold">
                            Peak NDVI
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewCycles.map((c, idx) => (
                          <tr key={c.date} className="border-b border-slate-100 last:border-b-0">
                            <td className="py-2 px-3 text-[#536878]">Cycle {idx + 1}</td>
                            <td className="py-2 px-3 text-[#061b32]">{c.date}</td>
                            <td className="py-2 px-3 text-right font-semibold text-[#059669]">
                              {c.val.toFixed(3)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleExportToPhenology}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>Open Full Phenological Analysis</span>
                </button>
              </div>
            )}

            {/* Tab 3: Embedded AI Analyst */}
            {drawerTab === "chat" && (
              <div key="chat" className="flex-1 flex flex-col min-h-0 animate-tabSwitch">
                <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#f4f8f7]">
                  {chatMessages.map((msg, i) => (
                    <div
                      key={i}
                      className={`p-3 rounded-xl text-xs leading-relaxed ${
                        msg.role === "user"
                          ? "bg-[#061b32] text-white ml-8"
                          : "bg-white border border-slate-200 text-[#1e293b] mr-4"
                      }`}
                    >
                      {msg.role === "user" ? (
                        msg.text
                      ) : (
                        <FormattedChatText text={msg.text} />
                      )}
                    </div>
                  ))}
                  {sendingChat && (
                    <div className="text-xs text-[#536878] flex items-center gap-1.5">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0b4d78]" />
                      <span>Analyzing telemetry...</span>
                    </div>
                  )}
                </div>

                <div className="p-3 border-t border-slate-200 bg-white space-y-2 shrink-0">
                  <div className="flex flex-wrap gap-1.5">
                    {["Monthly breakdown", "Irrigated or rainfed?", "NDWI & NSMI trends"].map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => handleSendChat(q)}
                        className="px-2 py-1 rounded border border-slate-200 bg-[#f4f8f7] hover:border-[#0b4d78] text-[11px] font-medium text-[#061b32] cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSendChat();
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Ask any question about this point..."
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-[#0b4d78]"
                    />
                    <button
                      type="submit"
                      disabled={sendingChat || !chatInput.trim()}
                      className="px-3 py-2 rounded-lg bg-[#061b32] hover:bg-[#0b4d78] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
