import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  MapContainer,
  TileLayer,
  Polygon,
  Polyline,
  CircleMarker,
  Marker,
  useMap,
  useMapEvents,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  Pentagon,
  Upload,
  Droplets,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Check,
  Undo2,
  X,
  RefreshCw,
  AlertCircle,
  ArrowUpRight,
  Bot,
  Crosshair,
} from "lucide-react";
import {
  geometryToLeafletPositions,
  formatArea,
  closePolygonRing,
  buildPondRecord,
} from "../../utils/geometryUtils";
import { pondMarkerIcon, formatMetricValue, getLatestValidObservation } from "./demoUtils";

function MapController({ mapRef, bounds, center }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
  }, [map, mapRef]);

  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16, animate: true });
    } else if (center) {
      map.flyTo([center.lat, center.lng], Math.max(map.getZoom(), 13), { duration: 0.45 });
    }
  }, [map, bounds, center]);

  return null;
}

function MapInteractionHandler({ isDrawing, onAddVertex, onSelectPoint }) {
  useMapEvents({
    click(e) {
      if (isDrawing) {
        onAddVertex({ lat: e.latlng.lat, lng: e.latlng.lng });
      } else {
        onSelectPoint({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
  });
  return null;
}

export default function DemoOverview({
  activePond,
  ponds,
  onSelectPond,
  onInspectMapPoint,
  onSaveDrawnPond,
  onImportGeoJson,
  timeseries,
  seriesStats,
  compositeState,
  filters,
  loadingSeries,
  backendError,
  pondZonalResult,
  loadingPondZonal,
  pondZonalError,
  onRunPondZonal,
  onNavigateTab,
  onOpenAssistant,
}) {
  const mapRef = useRef(null);
  const fileInputRef = useRef(null);

  const [basemap, setBasemap] = useState("satellite");
  const [showOverlay, setShowOverlay] = useState(true);
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftVertices, setDraftVertices] = useState([]);
  const [draftName, setDraftName] = useState("");
  const [pondRadiusM, setPondRadiusM] = useState(35);
  const [ringBufferM, setRingBufferM] = useState(200);
  const [manualCoords, setManualCoords] = useState("");
  const [coordError, setCoordError] = useState("");

  const compositeTileUrl = compositeState?.tileUrl || null;
  const compositeStatus = compositeState?.status || null;
  const compositeVisParams = compositeState?.visParams || null;

  const latestValid = useMemo(() => getLatestValidObservation(timeseries), [timeseries]);
  const latestRawRow =
    Array.isArray(timeseries) && timeseries.length > 0
      ? timeseries[timeseries.length - 1]
      : null;

  const areaInfo = formatArea(activePond?.areaSqM);
  const hasObservations = Array.isArray(timeseries) && timeseries.length > 0;
  const ndviMean = seriesStats?.ndvi?.mean;
  const ndwiMean = seriesStats?.ndwi?.mean;
  const nsmiMean = seriesStats?.nsmi?.mean;
  const validObsCount = seriesStats?.ndvi?.observation_count ?? 0;
  const totalObsCount = seriesStats?.ndvi?.total_observation_count ?? 0;
  const maskedObsCount = seriesStats?.ndvi?.missing_count ?? 0;

  const handleFinishDrawing = () => {
    const geom = closePolygonRing(draftVertices);
    if (!geom) return;
    const pond = buildPondRecord({
      name:
        draftName.trim() ||
        `Pond Boundary (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`,
      geometry: geom,
      source: "drawn-on-map",
    });
    if (pond) {
      onSaveDrawnPond(pond);
    }
    setIsDrawing(false);
    setDraftVertices([]);
    setDraftName("");
  };

  const handleFitAoi = () => {
    if (!mapRef.current) return;
    if (activePond?.bounds) {
      mapRef.current.fitBounds(activePond.bounds, { padding: [32, 32], maxZoom: 16 });
    } else if (activePond?.centroid) {
      mapRef.current.flyTo([activePond.centroid.lat, activePond.centroid.lng], 14, {
        duration: 0.4,
      });
    }
  };

  const handleCoordinateJump = (e) => {
    e.preventDefault();
    setCoordError("");
    const parts = manualCoords.split(/[,\s]+/).filter(Boolean);
    if (parts.length !== 2) {
      setCoordError("Enter lat, lng (e.g. 17.025, 81.850)");
      return;
    }
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      setCoordError("Coordinates out of valid GPS bounds.");
      return;
    }
    onInspectMapPoint({ lat, lng });
    setManualCoords("");
  };

  return (
    <div className="space-y-2.5">
      {/* Main Compact Split: Interactive Satellite Map + AOI Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_330px] gap-2.5 items-start">
        {/* Interactive Map Stage */}
        <section
          aria-label="Farm pond boundary map"
          className="flex flex-col rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] overflow-hidden"
        >
          {/* Map Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-[#1b324d] bg-[#f4f8f7] dark:bg-[#081322]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-xs font-bold text-[#061b32] dark:text-white whitespace-nowrap"
                style={{ fontFamily: "Georgia, serif" }}
              >
                AOI Map
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-[#536878] dark:text-[#94b0c2] truncate">
                {activePond
                  ? `${activePond.name} (${activePond.mode === "polygon" ? "Polygon" : "Point"})`
                  : "Import GeoJSON, draw pond boundary, or click map"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] p-0.5">
                <button
                  type="button"
                  onClick={() => setBasemap("satellite")}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    basemap === "satellite"
                      ? "bg-[#061b32] text-white dark:bg-[#bdeec8] dark:text-[#061b32] dark:font-semibold"
                      : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                  }`}
                >
                  Satellite
                </button>
                <button
                  type="button"
                  onClick={() => setBasemap("streets")}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    basemap === "streets"
                      ? "bg-[#061b32] text-white dark:bg-[#bdeec8] dark:text-[#061b32] dark:font-semibold"
                      : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                  }`}
                >
                  Reference
                </button>
              </div>

              {compositeTileUrl && (
                <button
                  type="button"
                  onClick={() => setShowOverlay((v) => !v)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                    showOverlay
                      ? "border-[#0b4d78] bg-[#e8f4fa] text-[#0b4d78] dark:border-[#38bdf8] dark:bg-[#0d2842] dark:text-[#7dd3fc]"
                      : "border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#536878] dark:text-[#94b0c2]"
                  }`}
                >
                  {showOverlay ? "Layer: On" : "Layer: Off"}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsDrawing((d) => !d);
                  setDraftVertices([]);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                  isDrawing
                    ? "border-[#059669] bg-[#059669] text-white"
                    : "border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-200 hover:border-[#0b4d78]"
                }`}
              >
                <Pentagon className="w-3 h-3" />
                <span>{isDrawing ? "Drawing" : "Draw Pond"}</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.geojson,application/json,application/geo+json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportGeoJson(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-200 hover:border-[#0b4d78] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3 h-3 text-[#0b4d78] dark:text-[#7dd3fc]" />
                <span>Import</span>
              </button>
            </div>
          </div>

          {isDrawing && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#e8f8f0] dark:bg-[#0c2920] border-b border-emerald-200 dark:border-emerald-900/60 text-xs">
              <div className="flex items-center gap-2 text-emerald-950 dark:text-emerald-200">
                <span>
                  Click pond boundary ({draftVertices.length} pts
                  {draftVertices.length < 3 ? ", need 3+" : ""})
                </span>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="Pond name..."
                  className="px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 text-xs w-36 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDraftVertices((v) => v.slice(0, -1))}
                  disabled={draftVertices.length === 0}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onClick={handleFinishDrawing}
                  disabled={draftVertices.length < 3}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#059669] hover:bg-[#047857] text-white font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsDrawing(false);
                    setDraftVertices([]);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#536878] dark:text-slate-300 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
          )}

          {/* Compact Leaflet Map Viewport */}
          <div className="relative h-[370px] lg:h-[420px] w-full bg-slate-100 dark:bg-[#07111e]">
            <MapContainer
              center={[
                activePond?.centroid?.lat ?? 17.025,
                activePond?.centroid?.lng ?? 81.85,
              ]}
              zoom={activePond ? 14 : 7}
              zoomControl={false}
              style={{
                width: "100%",
                height: "100%",
                cursor: isDrawing ? "crosshair" : "pointer",
              }}
            >
              {basemap === "satellite" ? (
                <TileLayer
                  attribution="&copy; Esri World Imagery"
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                />
              ) : (
                <TileLayer
                  attribution="&copy; OpenStreetMap"
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
              )}

              {showOverlay && compositeTileUrl && (
                <TileLayer url={compositeTileUrl} opacity={0.78} />
              )}

              {ponds.map((p) => {
                if (p.mode !== "polygon") return null;
                const pos = geometryToLeafletPositions(p.geometry);
                if (!pos) return null;
                const isSelected = activePond?.id === p.id;
                return (
                  <Polygon
                    key={p.id}
                    positions={pos}
                    pathOptions={
                      isSelected
                        ? {
                            color: "#059669",
                            weight: 3,
                            fillColor: "#059669",
                            fillOpacity: 0.2,
                          }
                        : {
                            color: "#0b4d78",
                            weight: 1.5,
                            fillColor: "#0b4d78",
                            fillOpacity: 0.08,
                            dashArray: "4, 4",
                          }
                    }
                    eventHandlers={{
                      click: (e) => {
                        if (!isDrawing) {
                          L.DomEvent.stopPropagation(e);
                          onSelectPond(p);
                        }
                      },
                    }}
                  />
                );
              })}

              {activePond?.centroid && activePond.mode === "point" && (
                <Marker
                  position={[activePond.centroid.lat, activePond.centroid.lng]}
                  icon={pondMarkerIcon}
                />
              )}

              {isDrawing && draftVertices.length > 0 && (
                <>
                  <Polyline
                    positions={draftVertices.map((v) => [v.lat, v.lng])}
                    pathOptions={{ color: "#059669", weight: 2.5, dashArray: "5, 5" }}
                  />
                  {draftVertices.map((v, idx) => (
                    <CircleMarker
                      key={idx}
                      center={[v.lat, v.lng]}
                      radius={5}
                      pathOptions={{
                        color: "#ffffff",
                        fillColor: "#059669",
                        fillOpacity: 1,
                        weight: 2,
                      }}
                    />
                  ))}
                </>
              )}

              <MapController
                mapRef={mapRef}
                bounds={activePond?.bounds}
                center={activePond?.mode === "point" ? activePond?.centroid : null}
              />
              <MapInteractionHandler
                isDrawing={isDrawing}
                onAddVertex={(v) => setDraftVertices((prev) => [...prev, v])}
                onSelectPoint={onInspectMapPoint}
              />
            </MapContainer>

            <div className="absolute top-2.5 right-2.5 z-[800] flex flex-col gap-1 bg-white/95 dark:bg-[#0b192b]/95 border border-slate-200 dark:border-[#1b324d] rounded-md p-1">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="Zoom in"
                className="p-1 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="Zoom out"
                className="p-1 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFitAoi}
                disabled={!activePond}
                aria-label="Fit selected pond"
                title="Fit selected pond"
                className="p-1 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Colorbar Legend / Empty Period / Prompt Notice */}
            {compositeStatus?.emptyPeriod ? (
              <div className="absolute bottom-2.5 left-2.5 z-[800] bg-amber-50/95 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-md px-3 py-2 text-xs max-w-xs">
                <div className="font-semibold">Empty Period (0 Valid Observations)</div>
                <div className="text-[11px] mt-0.5 leading-snug">
                  Scenes masked by SCL (Classes 4, 5, 6) or ≤ {filters?.max_cloud ?? 30}% cloud
                  filter.
                </div>
              </div>
            ) : compositeTileUrl &&
              compositeVisParams &&
              Array.isArray(compositeVisParams.palette) ? (
              <div className="absolute bottom-2.5 left-2.5 z-[800] bg-white/95 dark:bg-[#0b192b]/95 border border-slate-200 dark:border-[#1b324d] rounded-md px-2.5 py-1.5 min-w-[215px]">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#061b32] dark:text-white mb-1">
                  <span>
                    {compositeStatus?.index || "NDVI"} ({compositeStatus?.nativeResolutionM || 10}m)
                  </span>
                  <span className="font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                    {compositeVisParams.min}..{compositeVisParams.max}
                  </span>
                </div>
                <div
                  className="h-2 w-full rounded-sm border border-slate-200 dark:border-[#1b324d]"
                  style={{
                    background: `linear-gradient(to right, ${compositeVisParams.palette.join(", ")})`,
                  }}
                />
              </div>
            ) : !activePond ? (
              <div className="absolute bottom-2.5 left-2.5 right-14 sm:right-auto max-w-sm z-[800] bg-white/95 dark:bg-[#0b192b]/95 border border-slate-200 dark:border-[#1b324d] rounded-md px-3 py-2 text-xs text-[#536878] dark:text-slate-300">
                <span className="font-semibold text-[#061b32] dark:text-white">
                  No AOI selected:
                </span>{" "}
                Import GeoJSON, click <strong>Draw Pond</strong>, or click any location on the map.
              </div>
            ) : null}
          </div>
        </section>

        {/* Compact Side Information Panel */}
        <aside
          aria-label="Selected pond details"
          className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3.5 space-y-3"
        >
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1b324d]">
            <div className="min-w-0">
              <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
                Selected AOI Information
              </div>
              <h2
                className="text-sm font-bold text-[#061b32] dark:text-white m-0 mt-0.5 truncate"
                style={{ fontFamily: "Georgia, serif" }}
              >
                {activePond ? activePond.name : "No Pond Selected"}
              </h2>
            </div>
            {activePond && (
              <button
                type="button"
                onClick={() => onNavigateTab("ponds")}
                className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#0b4d78] dark:text-[#7dd3fc] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Details</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!activePond ? (
            <div className="space-y-2.5 text-xs text-[#536878] dark:text-[#94b0c2]">
              <p className="m-0 leading-relaxed">
                Start from an actual pond boundary or GPS point—no placeholder polygon is assumed.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#061b32] dark:bg-[#bdeec8] text-white dark:text-[#061b32] font-semibold cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import GeoJSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsDrawing(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-[#1b324d] text-[#061b32] dark:text-slate-200 font-semibold cursor-pointer"
                >
                  <Pentagon className="w-3.5 h-3.5" />
                  <span>Trace Boundary</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs m-0">
                <div>
                  <dt className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Coordinates</dt>
                  <dd className="m-0 font-mono tabular-nums font-semibold text-[#061b32] dark:text-white">
                    {activePond.centroid
                      ? `${activePond.centroid.lat.toFixed(4)}°N, ${activePond.centroid.lng.toFixed(4)}°E`
                      : "--"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Mode</dt>
                  <dd className="m-0 font-semibold text-[#061b32] dark:text-white">
                    {activePond.mode === "polygon" ? "Polygon AOI" : "Point (10m)"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Mapped Area</dt>
                  <dd className="m-0 font-mono tabular-nums font-semibold text-[#061b32] dark:text-white">
                    {areaInfo.primary}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Perimeter</dt>
                  <dd className="m-0 font-mono tabular-nums font-semibold text-[#061b32] dark:text-white">
                    {activePond.perimeterM != null
                      ? `${Math.round(activePond.perimeterM).toLocaleString()} m`
                      : "N/A"}
                  </dd>
                </div>
              </dl>

              {backendError && (
                <div className="rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-2.5 text-xs text-red-800 dark:text-red-300">
                  <div className="font-semibold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Backend Unavailable</span>
                  </div>
                  <p className="m-0 mt-0.5 leading-snug text-[11px]">{backendError}</p>
                </div>
              )}

              {/* Pond Zonal Buffer Analysis */}
              <div className="pt-2.5 border-t border-slate-200 dark:border-[#1b324d] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#061b32] dark:text-white">
                    Pond &amp; Buffer Analysis
                  </span>
                  <button
                    type="button"
                    onClick={() => onRunPondZonal(pondRadiusM, ringBufferM)}
                    disabled={loadingPondZonal}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-[#0b4d78] hover:bg-[#061b32] dark:bg-[#0284c7] text-white disabled:opacity-50 cursor-pointer"
                  >
                    {loadingPondZonal ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Droplets className="w-3 h-3" />
                    )}
                    <span>{loadingPondZonal ? "Analyzing..." : "Analyze Zone"}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="block">
                    <span className="text-[11px] text-[#536878] dark:text-[#94b0c2] block mb-0.5">
                      Core Radius (m)
                    </span>
                    <input
                      type="number"
                      min="15"
                      max="500"
                      value={pondRadiusM}
                      disabled={activePond.mode === "polygon"}
                      onChange={(e) => setPondRadiusM(Number(e.target.value))}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums disabled:opacity-50"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-[#536878] dark:text-[#94b0c2] block mb-0.5">
                      Buffer Ring (m)
                    </span>
                    <input
                      type="number"
                      min="50"
                      max="2000"
                      value={ringBufferM}
                      onChange={(e) => setRingBufferM(Number(e.target.value))}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums"
                    />
                  </label>
                </div>

                {pondZonalError && (
                  <p className="m-0 text-[11px] text-red-700 dark:text-red-400">{pondZonalError}</p>
                )}

                {pondZonalResult && (
                  <div className="rounded-md border border-slate-200 dark:border-[#1b324d] bg-[#f4f8f7] dark:bg-[#07111e] p-2.5 space-y-1.5 text-xs">
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Pond NDWI</div>
                        <div className="font-mono tabular-nums font-semibold text-[#0b4d78] dark:text-[#7dd3fc]">
                          {formatMetricValue(pondZonalResult.pond_zone?.NDWI)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Persistence</div>
                        <div className="font-mono tabular-nums font-semibold text-[#061b32] dark:text-white">
                          {pondZonalResult.pond_zone?.water_persistence_pct != null
                            ? `${pondZonalResult.pond_zone.water_persistence_pct}%`
                            : "Masked"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Buffer NDVI</div>
                        <div className="font-mono tabular-nums font-semibold text-[#059669] dark:text-[#34d399]">
                          {formatMetricValue(pondZonalResult.surrounding_agriculture_zone?.NDVI)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">Buffer NSMI</div>
                        <div className="font-mono tabular-nums font-semibold text-[#061b32] dark:text-white">
                          {formatMetricValue(pondZonalResult.surrounding_agriculture_zone?.NSMI)}
                        </div>
                      </div>
                    </div>

                    {pondZonalResult.landcover_esa_worldcover?.classes && (
                      <div className="pt-1.5 border-t border-slate-200 dark:border-[#1b324d] flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                        {Object.entries(pondZonalResult.landcover_esa_worldcover.classes)
                          .slice(0, 4)
                          .map(([clsName, pct]) => (
                            <span key={clsName}>
                              {clsName}: {pct}%
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab("timeseries")}
                  className="flex-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-[#1b324d] bg-[#f4f8f7] dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 text-xs font-semibold hover:border-[#0b4d78] cursor-pointer"
                >
                  Time-Series
                </button>
                <button
                  type="button"
                  onClick={onOpenAssistant}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-[#061b32] hover:bg-[#0b4d78] text-white text-xs font-semibold cursor-pointer"
                >
                  <Bot className="w-3.5 h-3.5 text-[#bdeec8]" />
                  <span>Ask Curve AI</span>
                </button>
              </div>
            </div>
          )}

          {/* Direct GPS Coordinate Entry + Quick Pond Switch */}
          <div className="pt-2.5 border-t border-slate-200 dark:border-[#1b324d] space-y-2 text-xs">
            <form onSubmit={handleCoordinateJump} className="space-y-1">
              <label className="block text-[11px] text-[#536878] dark:text-[#94b0c2]">
                Sample GPS (lat, lng)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={manualCoords}
                  onChange={(e) => setManualCoords(e.target.value)}
                  placeholder="17.0250, 81.8500"
                  className="flex-1 px-2 py-1 rounded border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:border-[#0b4d78]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#0b4d78] text-[#0b4d78] dark:text-[#7dd3fc] dark:border-[#38bdf8] hover:bg-[#0b4d78] hover:text-white font-semibold cursor-pointer"
                >
                  <Crosshair className="w-3 h-3" />
                  <span>Go</span>
                </button>
              </div>
              {coordError && <div className="text-[11px] text-red-600">{coordError}</div>}
            </form>

            {ponds.length > 1 && (
              <select
                aria-label="Switch registered pond"
                value={activePond?.id || ""}
                onChange={(e) => {
                  const found = ponds.find((p) => p.id === e.target.value);
                  if (found) onSelectPond(found);
                }}
                className="w-full px-2 py-1 rounded border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-xs text-[#061b32] dark:text-slate-100"
              >
                {ponds.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </aside>
      </div>

      {/* Compact 5-Card Telemetry Row (Fits on Screen Without Scrolling) */}
      <section
        aria-label="Key satellite observation indicators"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
      >
        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#536878] dark:text-[#94b0c2]">
            Latest Observation
          </div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#061b32] dark:text-white">
            {loadingSeries
              ? "Loading..."
              : latestValid
                ? latestValid.date
                : hasObservations
                  ? "All Masked"
                  : "Unavailable"}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] truncate">
            {latestValid
              ? `NDVI ${formatMetricValue(latestValid.NDVI, 3)}`
              : latestRawRow?.mask_reason || "Select AOI"}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#536878] dark:text-[#94b0c2]">
            Mean NDVI (10m)
          </div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#059669] dark:text-[#34d399]">
            {loadingSeries ? "Loading..." : formatMetricValue(ndviMean)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] truncate">
            {hasObservations
              ? `${validObsCount} valid · ${maskedObsCount} masked (${totalObsCount})`
              : "No series loaded"}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#536878] dark:text-[#94b0c2]">
            Mean NDWI (10m)
          </div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#0b4d78] dark:text-[#38bdf8]">
            {loadingSeries ? "Loading..." : formatMetricValue(ndwiMean)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#536878] dark:text-[#94b0c2] truncate">
            McFeeters surface water
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#536878] dark:text-[#94b0c2]">
            Mean NSMI (20m SWIR)
          </div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {loadingSeries ? "Loading..." : formatMetricValue(nsmiMean)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#536878] dark:text-[#94b0c2] truncate">
            Optical SWIR moisture proxy
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-medium text-[#536878] dark:text-[#94b0c2]">
            Mapped Area
          </div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#061b32] dark:text-white">
            {activePond ? areaInfo.primary : "Unavailable"}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] truncate">
            {activePond ? areaInfo.secondary : "Import or trace AOI"}
          </div>
        </div>
      </section>
    </div>
  );
}
