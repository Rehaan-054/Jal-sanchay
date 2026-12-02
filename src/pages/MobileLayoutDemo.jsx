import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  MapContainer,
  TileLayer,
  Marker,
  useMap,
  useMapEvents,
  Polygon,
} from "react-leaflet";
import L from "leaflet";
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
import "leaflet/dist/leaflet.css";

ChartJS.register(
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Legend,
  Tooltip,
  Filler
);
import {
  Map as MapIcon,
  SlidersHorizontal,
  BarChart3,
  Bot,
  Download,
  RefreshCw,
  ChevronUp,
  ChevronDown,
  X,
  Send,
  Smartphone,
  Tablet,
  Maximize2,
  ArrowLeft,
  MapPin,
  CheckCircle2,
  Layers,
  AlertTriangle,
} from "lucide-react";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import {
  computeDerivatives,
  computeRawSeriesStats,
  buildSeparateVisualSmoothedValues,
  interpolateNulls,
} from "../utils/timeseriesUtils";
import {
  getGeoTiffDownloadUrl,
  resolveBackendUrl,
  analyzeRag,
  chatRag,
} from "../services/api";
import {
  cachedGetComposite,
  cachedGetTimeseries,
} from "../utils/geeCache";

const customMarkerIcon = L.icon({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

const AOI_POLYGON = [
  [16.95, 81.75],
  [17.1, 81.75],
  [17.1, 81.95],
  [16.95, 81.95],
];

const AOI_GEOJSON = {
  type: "Polygon",
  coordinates: [
    [
      [81.75, 16.95],
      [81.75, 17.1],
      [81.95, 17.1],
      [81.95, 16.95],
      [81.75, 16.95],
    ],
  ],
};

function MapClickListener({ onSelectPoint }) {
  const map = useMapEvents({
    click(e) {
      map.flyTo(e.latlng, map.getZoom());
      onSelectPoint(e.latlng);
    },
  });
  return null;
}

function MapResizer({ trigger }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize();
    }, 340);
    const container = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(container);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [map, trigger]);
  return null;
}

const PRESETS = {
  phone: { label: "Mobile (390×844)", width: "390px", height: "800px" },
  compact: { label: "Compact (375×667)", width: "375px", height: "667px" },
  tablet: { label: "Tablet (768×820)", width: "768px", height: "820px" },
  full: { label: "Full Width", width: "100%", height: "calc(100vh - 110px)" },
};

export default function MobileLayoutDemo() {
  const [device, setDevice] = useState(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "full" : "phone"
  );

  // Mobile app sections: 'map' | 'filters' | 'analytics' | 'chat'
  const [activeSection, setActiveSection] = useState("map");
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Controls state
  const [form, setForm] = useState({
    start_date: "2020-01-01",
    end_date: "2020-12-31",
    max_cloud: 30,
  });
  const [indexType, setIndexType] = useState("NDVI");
  const [tileUrl, setTileUrl] = useState(null);
  const [compositeMeta, setCompositeMeta] = useState(null);
  const [loadingComposite, setLoadingComposite] = useState(false);
  const [backendError, setBackendError] = useState(null);
  const [compositeDownloadUrl, setCompositeDownloadUrl] = useState(null);

  // Point & Timeseries state
  const [selectedPoint, setSelectedPoint] = useState({ lat: 17.025, lng: 81.85 });
  const [timeseries, setTimeseries] = useState([]);
  const [loadingSeries, setLoadingSeries] = useState(false);
  const [showSmoothed, setShowSmoothed] = useState(false);
  const [showD1, setShowD1] = useState(false);
  const [showD2, setShowD2] = useState(false);

  // Chat state
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState([
    {
      role: "assistant",
      text: "Tap any point on the map, then ask about peak NDVI, seasonal decline, or water proxy trends.",
    },
  ]);
  const [sendingChat, setSendingChat] = useState(false);

  const downloadUrl =
    compositeMeta?.empty_period || backendError
      ? null
      : compositeDownloadUrl ||
        getGeoTiffDownloadUrl({
          index: indexType,
          start_date: form.start_date,
          end_date: form.end_date,
          max_cloud: Number(form.max_cloud),
          scale: indexType === "NSMI" ? 20 : 10,
          geometry: AOI_GEOJSON,
        });

  // Fetch initial sample point on mount so analytics section is immediately populated
  useEffect(() => {
    handlePointSelect({ lat: 17.025, lng: 81.85 }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLoadComposite = async () => {
    setLoadingComposite(true);
    setBackendError(null);
    try {
      const data = await cachedGetComposite({
        geometry: AOI_GEOJSON,
        start_date: form.start_date,
        end_date: form.end_date,
        max_cloud: Number(form.max_cloud),
        index_type: indexType,
        scale: indexType === "NSMI" ? 20 : 10,
      });
      if (!data.success) {
        throw new Error(data.error || "Composite load failed");
      }
      setTileUrl(data.empty_period ? null : data.tile_url);
      setCompositeDownloadUrl(data.empty_period ? null : resolveBackendUrl(data.download_url));
      setCompositeMeta({
        index_type: data.index_type,
        date_range: data.date_range,
        image_count: data.image_count,
        total_scene_count: data.total_scene_count,
        empty_period: Boolean(data.empty_period),
        stats: data.stats || null,
        max_cloud: form.max_cloud,
      });
      setFiltersExpanded(false);
      setActiveSection("map");
    } catch (err) {
      setTileUrl(null);
      setCompositeMeta(null);
      setCompositeDownloadUrl(null);
      setBackendError(err instanceof Error ? err.message : "GEE backend unavailable.");
    } finally {
      setLoadingComposite(false);
    }
  };

  const handlePointSelect = async (latlng, openSheet = true) => {
    setSelectedPoint(latlng);
    if (openSheet) setSheetOpen(true);
    setLoadingSeries(true);
    setBackendError(null);
    try {
      const data = await cachedGetTimeseries({
        point: { lat: latlng.lat, lng: latlng.lng },
        start_date: form.start_date,
        end_date: form.end_date,
        max_cloud: Number(form.max_cloud),
        index_type: indexType,
      });
      if (!data.success) {
        throw new Error(data.error || "Timeseries load failed");
      }
      setTimeseries(Array.isArray(data.data) ? data.data : []);
    } catch (err) {
      setTimeseries([]);
      setBackendError(err instanceof Error ? err.message : "GEE backend unavailable.");
    } finally {
      setLoadingSeries(false);
    }
  };

  const handleSendChat = async (customQ) => {
    const q = (customQ || chatInput).trim();
    if (!q || sendingChat) return;
    setChatMessages((prev) => [...prev, { role: "user", text: q }]);
    if (!customQ) setChatInput("");
    setSendingChat(true);
    try {
      await analyzeRag({ data: timeseries });
      const data = await chatRag({
        question: q,
        context: { curve: timeseries, point: selectedPoint },
      });
      setChatMessages((prev) => [
        ...prev,
        { role: "assistant", text: data.answer || "No answer returned." },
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

  const visualSgValues = buildSeparateVisualSmoothedValues(timeseries, "NDVI");
  const derivativeSeries = computeDerivatives(interpolateNulls(timeseries, ["NDVI"]), ["NDVI"]);

  const handleExportCsv = () => {
    if (!timeseries.length) return;
    const headers = [
      "date",
      "lat",
      "lng",
      "NDVI_raw",
      "NDVI_sg_visual",
      "NDWI",
      "NSMI",
      "cloud_pct",
      "valid_pixel_count_10m",
      "valid_pixel_count_20m",
      "masked",
      "mask_reason",
      "NDVI_d1",
      "NDVI_d2",
    ];
    const rows = timeseries.map((d, i) => [
      d.date,
      selectedPoint.lat.toFixed(5),
      selectedPoint.lng.toFixed(5),
      d.NDVI ?? "",
      visualSgValues[i] ?? "",
      d.NDWI ?? "",
      d.NSMI ?? "",
      d.cloud_pct ?? "",
      d.valid_pixel_count_10m ?? "",
      d.valid_pixel_count_20m ?? "",
      d.masked ? "true" : "false",
      `"${String(d.mask_reason || "").replace(/"/g, '""')}"`,
      derivativeSeries[i]?.NDVI_d1 ?? "",
      derivativeSeries[i]?.NDVI_d2 ?? "",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mobile_sentinel2_${selectedPoint.lat.toFixed(3)}_${selectedPoint.lng.toFixed(3)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeStatKey = indexType === "TRUE_COLOR" ? "NDVI" : indexType;
  const rawStats = computeRawSeriesStats(timeseries, activeStatKey);
  const avgNdvi = rawStats.mean !== null ? rawStats.mean.toFixed(3) : "--";
  const medNdvi = rawStats.median !== null ? rawStats.median.toFixed(3) : "--";
  const maxNdvi = rawStats.max !== null ? rawStats.max.toFixed(3) : "--";
  const minNdvi = rawStats.min !== null ? rawStats.min.toFixed(3) : "--";

  const chartDatasets = [
    {
      label: "NDVI (Raw)",
      data: timeseries.map((d) => d.NDVI),
      borderColor: "#10b981",
      backgroundColor: "rgba(16, 185, 129, 0.14)",
      borderWidth: 2.5,
      fill: true,
      tension: 0.25,
      pointRadius: 2,
      spanGaps: false,
    },
    ...(showSmoothed
      ? [
          {
            label: "NDVI (SG Visual)",
            data: visualSgValues,
            borderColor: "#0f766e",
            borderWidth: 2,
            borderDash: [4, 3],
            fill: false,
            tension: 0.35,
            pointRadius: 0,
            spanGaps: true,
          },
        ]
      : []),
    ...(showD1
      ? [
          {
            label: "NDVI d1 (Rate)",
            data: derivativeSeries.map((d) => d.NDVI_d1),
            borderColor: "#3b82f6",
            borderWidth: 1.8,
            borderDash: [5, 4],
            fill: false,
            tension: 0.35,
            pointRadius: 0,
          },
        ]
      : []),
    ...(showD2
      ? [
          {
            label: "NDVI d2 (Accel)",
            data: derivativeSeries.map((d) => d.NDVI_d2),
            borderColor: "#8b5cf6",
            borderWidth: 1.5,
            borderDash: [2, 3],
            fill: false,
            tension: 0.35,
            pointRadius: 0,
          },
        ]
      : []),
  ];

  const currentPreset = PRESETS[device];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Demo Control Header (visible on desktop preview) */}
      <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-white">
                Mobile Sectioning Format — Interactive Demo
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/70">
                Preview Only
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Collapsible controls + bottom sheet + 4-section bottom tab bar (Map / Filters / Analytics / AI Chat)
            </p>
          </div>
        </div>

        {/* Viewport Switcher */}
        <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs">
          <button
            onClick={() => setDevice("phone")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded ${
              device === "phone" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>390×844</span>
          </button>
          <button
            onClick={() => setDevice("compact")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded ${
              device === "compact" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Smartphone className="w-3 h-3" />
            <span>375×667</span>
          </button>
          <button
            onClick={() => setDevice("tablet")}
            className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded ${
              device === "tablet" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Tablet className="w-3.5 h-3.5" />
            <span>768px</span>
          </button>
          <button
            onClick={() => setDevice("full")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded ${
              device === "full" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Full</span>
          </button>
        </div>
      </div>

      {/* Centered Mobile Viewport Shell */}
      <div className="flex-1 flex items-center justify-center p-2 sm:p-6 overflow-auto bg-[radial-gradient(circle_at_top,_#0f2744_0%,_#020617_70%)]">
        <div
          style={{
            width: currentPreset.width,
            height: currentPreset.height,
          }}
          className={`bg-slate-50 text-slate-900 flex flex-col overflow-hidden relative transition-all duration-300 ${
            device === "full"
              ? "rounded-none"
              : "rounded-[32px] border-[8px] border-slate-800 shadow-[0_25px_70px_rgba(0,0,0,0.65)]"
          }`}
        >
          {/* SECTION 1: Compact Non-Overlapping Mobile Navbar */}
          <header className="bg-[#061b32] text-white px-3.5 py-2.5 flex items-center justify-between shrink-0 shadow-md">
            <div className="flex items-center gap-2">
              <img
                src="/isro-logo.webp"
                alt="ISRO"
                className="w-7 h-7 object-contain rounded bg-slate-900/50"
              />
              <div>
                <div className="font-serif text-sm font-bold leading-tight">
                  Jal Sanchay
                </div>
                <div className="text-[9px] uppercase tracking-widest text-teal-200">
                  Geospatial Intelligence
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono bg-white/10 px-2 py-0.5 rounded-full text-teal-200">
                {indexType}
              </span>
              <img
                src="/sahe-logo.png"
                alt="SAHE"
                className="w-7 h-7 rounded-full bg-white p-0.5 object-contain"
              />
            </div>
          </header>

          {/* SECTION 2: Collapsible Quick Parameter Strip (when in Map section) */}
          {activeSection === "map" && (
            <div className="bg-white border-b border-slate-200 shrink-0 z-20">
              <button
                type="button"
                onClick={() => setFiltersExpanded((prev) => !prev)}
                className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <div className="flex items-center gap-2 truncate">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="truncate">
                    {form.start_date} → {form.end_date} • Cloud ≤{form.max_cloud}% • {indexType}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-blue-600 shrink-0 ml-2">
                  {filtersExpanded ? (
                    <>
                      Hide <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      Edit <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                </span>
              </button>

              {filtersExpanded && (
                <div className="px-3.5 pb-3 pt-1 space-y-2.5 bg-slate-50 border-t border-slate-200">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Start Date
                      </label>
                      <input
                        type="date"
                        value={form.start_date}
                        onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        End Date
                      </label>
                      <input
                        type="date"
                        value={form.end_date}
                        onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Cloud % (0-100)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={form.max_cloud}
                        onChange={(e) => setForm({ ...form, max_cloud: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Index Type
                      </label>
                      <select
                        value={indexType}
                        onChange={(e) => setIndexType(e.target.value)}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium"
                      >
                        <option value="NDVI">NDVI</option>
                        <option value="NDWI">NDWI</option>
                        <option value="NSMI">NSMI</option>
                        <option value="TRUE_COLOR">True Color</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleLoadComposite}
                      disabled={loadingComposite}
                      className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold shadow-sm"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingComposite ? "animate-spin" : ""}`} />
                      <span>Load Composite</span>
                    </button>
                    <a
                      href={downloadUrl}
                      download={`${indexType}_${form.start_date}_to_${form.end_date}.tif`}
                      className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-white border border-blue-600 text-blue-600 text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>GeoTIFF</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MAIN MOBILE BODY */}
          <div className="flex-1 min-h-0 relative overflow-hidden flex flex-col">
            {/* VIEW A: MAP SECTION (75-85% viewport height) */}
            {activeSection === "map" && (
              <div key="map" className="relative flex-1 w-full h-full animate-tabSwitch">
                <MapContainer
                  center={[17.02, 81.85]}
                  zoom={11}
                  style={{ height: "100%", width: "100%" }}
                  zoomControl={false}
                >
                  <TileLayer
                    attribution="&copy; Esri"
                    url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                  />
                  {tileUrl && <TileLayer url={tileUrl} opacity={0.65} />}
                  <Polygon
                    positions={AOI_POLYGON}
                    pathOptions={{ color: "#3b82f6", weight: 2, dashArray: "5,5", fillOpacity: 0.08 }}
                  />
                  {selectedPoint && (
                    <Marker
                      position={[selectedPoint.lat, selectedPoint.lng]}
                      icon={customMarkerIcon}
                    />
                  )}
                  <MapResizer trigger={device} />
                  <MapClickListener onSelectPoint={(pt) => handlePointSelect(pt, true)} />
                </MapContainer>

                {/* Honest Backend Error Banner */}
                {backendError && (
                  <div className="absolute top-2.5 inset-x-2.5 z-[450] bg-red-50/95 border border-red-300 text-red-900 text-[11px] px-3 py-2 rounded-lg shadow-md flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">{backendError}</span>
                  </div>
                )}

                {/* Composite Status Chip */}
                {compositeMeta && !backendError && (
                  <div className="absolute top-2.5 left-2.5 z-[400] bg-slate-900/90 text-white text-[10px] px-2.5 py-1 rounded-full shadow-md flex items-center gap-1.5 backdrop-blur">
                    <CheckCircle2
                      className={`w-3 h-3 ${
                        compositeMeta.empty_period ? "text-amber-400" : "text-emerald-400"
                      }`}
                    />
                    <span>
                      {compositeMeta.empty_period
                        ? `Empty period (0/${compositeMeta.total_scene_count ?? 0} scenes pass mask)`
                        : `${compositeMeta.index_type} median (${compositeMeta.date_range})`}
                    </span>
                  </div>
                )}

                {/* Tap Hint Pill when Sheet is closed */}
                {!sheetOpen && (
                  <button
                    type="button"
                    onClick={() => setSheetOpen(true)}
                    className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] bg-slate-900/90 text-white text-xs font-medium px-3.5 py-2 rounded-full shadow-xl flex items-center gap-2 border border-white/15 whitespace-nowrap"
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      Tap map or open sheet ({selectedPoint.lat.toFixed(2)}°, {selectedPoint.lng.toFixed(2)}°)
                    </span>
                  </button>
                )}

                {/* SECTION 3: Mobile Bottom Sheet replacing Desktop 460px Floating Popup */}
                {sheetOpen && (
                  <div className="absolute inset-x-0 bottom-0 z-[500] bg-white rounded-t-2xl shadow-[0_-10px_40px_rgba(0,0,0,0.28)] border-t border-slate-200 max-h-[68%] flex flex-col animate-sheetUp">
                    {/* Grab Handle */}
                    <div className="flex justify-center pt-2 pb-1">
                      <div className="w-10 h-1 rounded-full bg-slate-300" />
                    </div>

                    {/* Sheet Header */}
                    <div className="px-4 pb-2 border-b border-slate-100 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          <span>📊 Point Summary</span>
                          <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                            Avg NDVI {avgNdvi}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {selectedPoint.lat.toFixed(4)}°N, {selectedPoint.lng.toFixed(4)}°E
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveSection("analytics")}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-semibold"
                        >
                          Full Charts →
                        </button>
                        <button
                          type="button"
                          onClick={() => setSheetOpen(false)}
                          className="p-1 rounded-lg bg-slate-100 text-slate-500"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Sheet Content */}
                    <div className="p-3 overflow-y-auto space-y-2.5">
                      <div className="h-36 w-full bg-slate-50 rounded-xl p-2 border border-slate-200">
                        {loadingSeries ? (
                          <div className="h-full flex items-center justify-center text-xs text-slate-400">
                            Loading time series...
                          </div>
                        ) : (
                          <Line
                            data={{
                              labels: timeseries.map((d) => d.date),
                              datasets: [
                                {
                                  label: "NDVI (Raw)",
                                  data: timeseries.map((d) => d.NDVI),
                                  borderColor: "#10b981",
                                  borderWidth: 2,
                                  tension: 0.25,
                                  pointRadius: 1.5,
                                  spanGaps: false,
                                },
                              ],
                            }}
                            options={{
                              responsive: true,
                              maintainAspectRatio: false,
                              plugins: { legend: { display: false } },
                              scales: {
                                x: { ticks: { maxTicksLimit: 5, font: { size: 9 } } },
                                y: { ticks: { maxTicksLimit: 4, font: { size: 9 } } },
                              },
                            }}
                          />
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleExportCsv}
                          className="flex items-center justify-center gap-1.5 py-2 rounded-lg border border-emerald-600 text-emerald-700 text-xs font-semibold bg-emerald-50/50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveSection("chat")}
                          className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                        >
                          <Bot className="w-3.5 h-3.5" />
                          <span>Ask AI Analyst</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* VIEW B: DEDICATED FILTERS & COMPOSITE SECTION */}
            {activeSection === "filters" && (
              <div key="filters" className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50 animate-tabSwitch">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Composite &amp; AOI Parameters
                  </h2>
                  <p className="text-xs text-slate-500">
                    Dedicated mobile section keeps map uncluttered while adjusting dates, cloud filter, and spectral index.
                  </p>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 shadow-sm">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={form.start_date}
                      onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      End Date
                    </label>
                    <input
                      type="date"
                      value={form.end_date}
                      onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Max Cloud Coverage: {form.max_cloud}%
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={form.max_cloud}
                      onChange={(e) => setForm({ ...form, max_cloud: Number(e.target.value) })}
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Spectral Index
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {["NDVI", "NDWI", "NSMI", "TRUE_COLOR"].map((idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setIndexType(idx)}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-all ${
                            indexType === idx
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-slate-50 text-slate-700 border-slate-200"
                          }`}
                        >
                          {idx === "TRUE_COLOR" ? "True Color" : idx}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleLoadComposite}
                    disabled={loadingComposite}
                    className="w-full py-3 rounded-xl bg-blue-600 text-white font-semibold text-sm shadow-md flex items-center justify-center gap-2"
                  >
                    <Layers className="w-4 h-4" />
                    <span>{loadingComposite ? "Loading Composite..." : "Load Composite on Map"}</span>
                  </button>

                  <a
                    href={downloadUrl}
                    download={`${indexType}_${form.start_date}_to_${form.end_date}.tif`}
                    className="w-full py-2.5 rounded-xl bg-white border-2 border-blue-600 text-blue-600 font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download {indexType} GeoTIFF</span>
                  </a>
                </div>
              </div>
            )}

            {/* VIEW C: STACKED ANALYTICS SECTION */}
            {activeSection === "analytics" && (
              <div key="analytics" className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50 animate-tabSwitch">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      📊 Time-Series Analytics
                    </h2>
                    <p className="text-[11px] text-slate-500 font-mono">
                      📍 {selectedPoint.lat.toFixed(4)}, {selectedPoint.lng.toFixed(4)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>

                {backendError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{backendError}</span>
                  </div>
                )}

                {/* Raw Stats Summary Cards */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2 text-center">
                    <div className="text-[10px] font-bold text-emerald-700 uppercase">Mean / Med</div>
                    <div className="text-sm font-bold text-emerald-900 font-mono">
                      {avgNdvi} / {medNdvi}
                    </div>
                  </div>
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-2 text-center">
                    <div className="text-[10px] font-bold text-blue-700 uppercase">Min / Max</div>
                    <div className="text-sm font-bold text-blue-900 font-mono">
                      {minNdvi} / {maxNdvi}
                    </div>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-2 text-center">
                    <div className="text-[10px] font-bold text-amber-700 uppercase">Gaps / Pixels</div>
                    <div className="text-sm font-bold text-amber-900 font-mono">
                      {rawStats.missing_count} / {rawStats.valid_pixel_count}
                    </div>
                  </div>
                </div>

                {/* Derivative & Visual Smoothing Toggle Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold shrink-0">
                    Raw NDVI ({rawStats.observation_count}/{rawStats.total_observation_count})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSmoothed((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border shrink-0 ${
                      showSmoothed
                        ? "bg-teal-700 text-white border-teal-700"
                        : "bg-white text-slate-600 border-slate-200"
                    }`}
                  >
                    + SG Visual
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowD1((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border shrink-0 ${
                      showD1
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white text-slate-600 border-slate-200"
                    }`}
                  >
                    + 1st Derivative (d1)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowD2((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border shrink-0 ${
                      showD2
                        ? "bg-purple-600 text-white border-purple-600"
                        : "bg-white text-slate-600 border-slate-200"
                    }`}
                  >
                    + 2nd Derivative (d2)
                  </button>
                </div>

                {/* Full-width Mobile Chart */}
                <div className="bg-white rounded-xl border border-slate-200 p-3 h-64 shadow-sm">
                  <Line
                    data={{
                      labels: timeseries.map((d) => d.date),
                      datasets: chartDatasets,
                    }}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: {
                          position: "bottom",
                          labels: { boxWidth: 10, font: { size: 10 } },
                        },
                      },
                      scales: {
                        x: { ticks: { maxTicksLimit: 6, font: { size: 9 } } },
                        y: { ticks: { maxTicksLimit: 6, font: { size: 9 } } },
                      },
                    }}
                  />
                </div>
              </div>
            )}

            {/* VIEW D: FULL-SCREEN MOBILE AI CHAT SECTION */}
            {activeSection === "chat" && (
              <div key="chat" className="flex-1 flex flex-col bg-slate-50 min-h-0 animate-tabSwitch">
                <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-indigo-600" />
                    <span className="text-xs font-bold text-slate-900">
                      RAG Satellite Analyst
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono text-slate-500">
                      {selectedPoint.lat.toFixed(3)}°, {selectedPoint.lng.toFixed(3)}°
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveSection("analytics")}
                      aria-label="Close AI chat"
                      className="p-1 rounded-md border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-300 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="px-3 py-2 flex gap-1.5 overflow-x-auto bg-white border-b border-slate-100 shrink-0">
                  {["Peak NDVI?", "Seasonal trend?", "Farm pond impact?"].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => handleSendChat(q)}
                      className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-medium shrink-0"
                    >
                      {q}
                    </button>
                  ))}
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {chatMessages.map((m, i) => (
                    <div
                      key={i}
                      className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                          m.role === "user"
                            ? "bg-indigo-600 text-white"
                            : "bg-white border border-slate-200 text-slate-800 shadow-sm"
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  ))}
                  {sendingChat && (
                    <div className="text-xs text-slate-400 italic">Analyzing NDVI index...</div>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendChat();
                  }}
                  className="p-2.5 bg-white border-t border-slate-200 flex gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ask about NDVI curve..."
                    className="flex-1 px-3 py-2 bg-slate-100 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={sendingChat}
                    className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* SECTION 4: Thumb-Friendly Mobile Bottom Tab Bar */}
          <nav className="bg-white border-t border-slate-200 grid grid-cols-4 shrink-0 px-1 py-1.5 shadow-[0_-2px_10px_rgba(0,0,0,0.05)]">
            {[
              { id: "map", label: "Map", icon: MapIcon },
              { id: "filters", label: "Controls", icon: SlidersHorizontal },
              { id: "analytics", label: "Charts", icon: BarChart3 },
              { id: "chat", label: "AI Chat", icon: Bot },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSection(tab.id)}
                  className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors ${
                    active ? "text-blue-600 bg-blue-50/80 font-bold" : "text-slate-500 font-medium"
                  }`}
                >
                  <Icon className="w-4 h-4 mb-0.5" />
                  <span className="text-[10px]">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
