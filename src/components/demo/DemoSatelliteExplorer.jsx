import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, TileLayer, Polygon, Marker, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  Layers,
  Download,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Columns2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { geometryToLeafletPositions } from "../../utils/geometryUtils";
import { cachedGetComposite } from "../../utils/geeCache";
import { getGeoTiffDownloadUrl, resolveBackendUrl } from "../../services/api";
import { INDEX_LAYER_META, pondMarkerIcon, formatMetricValue } from "./demoUtils";

function ExplorerMapController({ mapRef, bounds, center, syncTarget }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
  }, [map, mapRef]);

  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: false });
    } else if (center) {
      map.setView([center.lat, center.lng], 13, { animate: false });
    }
  }, [map, bounds, center]);

  useEffect(() => {
    if (!syncTarget) return;
    const onMoveEnd = () => {
      if (syncTarget.current && syncTarget.current !== map) {
        const c = map.getCenter();
        const z = map.getZoom();
        const other = syncTarget.current;
        if (
          Math.abs(other.getCenter().lat - c.lat) > 0.0001 ||
          Math.abs(other.getCenter().lng - c.lng) > 0.0001 ||
          other.getZoom() !== z
        ) {
          other.setView(c, z, { animate: false });
        }
      }
    };
    map.on("moveend", onMoveEnd);
    return () => map.off("moveend", onMoveEnd);
  }, [map, syncTarget]);

  return null;
}

function ColorLegend({ indexType, visParams }) {
  const meta = INDEX_LAYER_META[indexType] || INDEX_LAYER_META.NDVI;
  const legend =
    visParams?.palette && Array.isArray(visParams.palette)
      ? visParams
      : meta.defaultLegend;

  if (!legend) {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white/95 dark:bg-[#0b192b]/95 px-3 py-2 text-xs text-[#061b32] dark:text-slate-100">
        <div className="font-semibold">True Color RGB [B4, B3, B2]</div>
        <div className="text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
          Surface Reflectance 0 – 3000 (10m)
        </div>
      </div>
    );
  }

  const minVal = Number(legend.min);
  const maxVal = Number(legend.max);
  const midVal = ((minVal + maxVal) / 2).toFixed(2);

  return (
    <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white/95 dark:bg-[#0b192b]/95 px-3 py-2 text-xs min-w-[210px]">
      <div className="flex items-center justify-between gap-2 font-semibold text-[#061b32] dark:text-white mb-1">
        <span>{meta.label} Scale</span>
        <span className="font-mono tabular-nums text-[11px] text-[#536878] dark:text-[#94b0c2]">
          {meta.resolution}
        </span>
      </div>
      <div
        className="h-2.5 w-full rounded-sm border border-slate-200 dark:border-[#1b324d]"
        style={{ background: `linear-gradient(to right, ${legend.palette.join(", ")})` }}
      />
      <div className="flex justify-between font-mono tabular-nums text-[11px] text-[#536878] dark:text-[#94b0c2] mt-1">
        <span>{minVal}</span>
        <span>{midVal}</span>
        <span>{maxVal}</span>
      </div>
    </div>
  );
}

function getSamplingGeometry(pond) {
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

export default function DemoSatelliteExplorer({
  activePond,
  filters,
  indexType,
  onChangeIndexType,
  compositeState,
  onLoadComposite,
}) {
  const singleMapRef = useRef(null);
  const beforeMapRef = useRef(null);
  const afterMapRef = useRef(null);

  const [opacity, setOpacity] = useState(0.82);
  const [compareMode, setCompareMode] = useState(false);

  const [beforeRange, setBeforeRange] = useState({
    start_date: "2019-01-01",
    end_date: "2019-12-31",
  });
  const [afterRange, setAfterRange] = useState({
    start_date: filters.start_date,
    end_date: filters.end_date,
  });

  const [beforeComposite, setBeforeComposite] = useState(null);
  const [afterComposite, setAfterComposite] = useState(null);
  const [loadingBefore, setLoadingBefore] = useState(false);
  const [loadingAfter, setLoadingAfter] = useState(false);
  const [compareError, setCompareError] = useState(null);

  const polygonPositions = useMemo(
    () => (activePond?.geometry ? geometryToLeafletPositions(activePond.geometry) : null),
    [activePond?.geometry]
  );

  useEffect(() => {
    setAfterRange({ start_date: filters.start_date, end_date: filters.end_date });
  }, [filters.start_date, filters.end_date]);

  const activeMeta = INDEX_LAYER_META[indexType] || INDEX_LAYER_META.NDVI;

  const downloadUrl = useMemo(() => {
    const geom = getSamplingGeometry(activePond);
    if (!geom || compositeState.emptyPeriod || compositeState.error) return null;
    if (compositeState.downloadUrl) return compositeState.downloadUrl;
    if (!compositeState.tileUrl) return null;
    return getGeoTiffDownloadUrl({
      index: indexType,
      start_date: filters.start_date,
      end_date: filters.end_date,
      max_cloud: Number(filters.max_cloud),
      scale: indexType === "NSMI" ? 20 : 10,
      geometry: geom,
    });
  }, [activePond, compositeState, indexType, filters]);

  const handleLoadComparison = async () => {
    const geom = getSamplingGeometry(activePond);
    if (!geom) return;
    setCompareError(null);
    setLoadingBefore(true);
    setLoadingAfter(true);

    const common = {
      geometry: geom,
      max_cloud: Number(filters.max_cloud),
      index_type: indexType,
      scale: indexType === "NSMI" ? 20 : 10,
    };

    try {
      const [resA, resB] = await Promise.all([
        cachedGetComposite({ ...common, ...beforeRange }).finally(() => setLoadingBefore(false)),
        cachedGetComposite({ ...common, ...afterRange }).finally(() => setLoadingAfter(false)),
      ]);
      setBeforeComposite(resA);
      setAfterComposite(resB);
    } catch (err) {
      setCompareError(
        err instanceof Error ? err.message : "Failed to load side-by-side Earth Engine composites."
      );
      setLoadingBefore(false);
      setLoadingAfter(false);
    }
  };

  const beforeMed = beforeComposite?.stats?.median;
  const afterMed = afterComposite?.stats?.median;
  const observedDelta =
    beforeMed != null && afterMed != null
      ? Number((afterMed - beforeMed).toFixed(4))
      : null;

  return (
    <div className="space-y-2.5">
      {/* Compact Explorer Control Strip */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2
              className="text-sm font-bold text-[#061b32] dark:text-white m-0"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Satellite Layer Explorer
            </h2>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-[#536878] dark:text-[#94b0c2] truncate">
              {activeMeta.fullName} · {activeMeta.formula} ({activeMeta.resolution})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Spectral layer selector"
              className="inline-flex flex-wrap items-center rounded-md border border-slate-200 dark:border-[#1b324d] bg-[#f4f8f7] dark:bg-[#07111e] p-0.5 gap-0.5"
            >
              {Object.values(INDEX_LAYER_META).map((item) => {
                const active = indexType === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeIndexType(item.id)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? "bg-[#061b32] text-white dark:bg-[#bdeec8] dark:text-[#061b32]"
                        : "text-[#536878] dark:text-[#94b0c2] hover:text-[#061b32] dark:hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setCompareMode((m) => !m)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                compareMode
                  ? "border-[#0b4d78] bg-[#e8f4fa] text-[#0b4d78] dark:border-[#38bdf8] dark:bg-[#0d2842] dark:text-[#7dd3fc]"
                  : "border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-200 hover:border-[#0b4d78]"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>{compareMode ? "Single Map" : "Before / After"}</span>
            </button>
          </div>
        </div>

        {/* Opacity, Compare Dates (when active) & Execute Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200 dark:border-[#1b324d] text-xs">
          {compareMode ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[#536878] dark:text-[#94b0c2] font-medium">Before (A):</span>
                <input
                  type="date"
                  value={beforeRange.start_date}
                  onChange={(e) =>
                    setBeforeRange((r) => ({ ...r, start_date: e.target.value }))
                  }
                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-[11px]"
                />
                <input
                  type="date"
                  value={beforeRange.end_date}
                  onChange={(e) =>
                    setBeforeRange((r) => ({ ...r, end_date: e.target.value }))
                  }
                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-[11px]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[#536878] dark:text-[#94b0c2] font-medium">After (B):</span>
                <input
                  type="date"
                  value={afterRange.start_date}
                  onChange={(e) =>
                    setAfterRange((r) => ({ ...r, start_date: e.target.value }))
                  }
                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-[11px]"
                />
                <input
                  type="date"
                  value={afterRange.end_date}
                  onChange={(e) =>
                    setAfterRange((r) => ({ ...r, end_date: e.target.value }))
                  }
                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-[#061b32] dark:text-slate-100 font-mono tabular-nums text-[11px]"
                />
              </div>
            </div>
          ) : (
            <div className="font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
              Active Window: {filters.start_date} to {filters.end_date} · Cloud ≤{" "}
              {filters.max_cloud}%
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 ml-auto">
            <label className="flex items-center gap-2 text-xs">
              <span className="text-[#536878] dark:text-[#94b0c2]">Opacity</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="w-24 accent-[#0b4d78] dark:accent-[#38bdf8] cursor-pointer"
              />
              <span className="font-mono tabular-nums font-semibold text-[#061b32] dark:text-white w-9 text-right">
                {Math.round(opacity * 100)}%
              </span>
            </label>

            {!compareMode ? (
              <>
                <button
                  type="button"
                  onClick={onLoadComposite}
                  disabled={!activePond || compositeState.loading}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#0b4d78] dark:hover:bg-[#0284c7] text-white text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {compositeState.loading ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Layers className="w-3.5 h-3.5" />
                  )}
                  <span>{compositeState.loading ? "Loading..." : "Load Composite"}</span>
                </button>

                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={`${indexType}_${filters.start_date}_to_${filters.end_date}.tif`}
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md border border-[#0b4d78] text-[#0b4d78] dark:text-[#7dd3fc] dark:border-[#38bdf8] hover:bg-[#0b4d78] hover:text-white text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>GeoTIFF</span>
                  </a>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={handleLoadComparison}
                disabled={!activePond || loadingBefore || loadingAfter}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#0b4d78] dark:hover:bg-[#0284c7] text-white text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {loadingBefore || loadingAfter ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Columns2 className="w-3.5 h-3.5" />
                )}
                <span>Compare Windows</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {!activePond && (
        <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-4 text-xs text-[#536878] dark:text-[#94b0c2]">
          Select or import a farm pond AOI in the Overview or Farm Ponds tab to render Sentinel-2
          layers.
        </div>
      )}

      {/* Single Map Layer Explorer */}
      {activePond && !compareMode && (
        <div className="space-y-2.5">
          {compositeState.error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-800 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Composite Unavailable</div>
                <p className="m-0 mt-0.5">{compositeState.error}</p>
              </div>
            </div>
          )}

          {compositeState.status && !compositeState.error && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                {compositeState.emptyPeriod ? (
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#059669] dark:text-[#34d399] shrink-0" />
                )}
                <span className="font-semibold text-[#061b32] dark:text-white">
                  {compositeState.emptyPeriod
                    ? `No valid observations (${compositeState.status.imageCount}/${compositeState.status.totalSceneCount} scenes at <=${filters.max_cloud}% cloud)`
                    : `${compositeState.status.index} Median Composite (${compositeState.status.nativeResolutionM}m) · ${compositeState.status.imageCount}/${compositeState.status.totalSceneCount} scenes`}
                </span>
              </div>
              {compositeState.status.stats && !compositeState.emptyPeriod && (
                <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                  <span>Mean: {formatMetricValue(compositeState.status.stats.mean)}</span>
                  <span>·</span>
                  <span>Median: {formatMetricValue(compositeState.status.stats.median)}</span>
                  <span>·</span>
                  <span>{compositeState.status.stats.valid_pixel_count ?? 0} px</span>
                </div>
              )}
            </div>
          )}

          <div className="relative h-[410px] rounded-lg border border-slate-200 dark:border-[#1b324d] overflow-hidden bg-slate-100 dark:bg-[#07111e]">
            <MapContainer
              center={[activePond.centroid.lat, activePond.centroid.lng]}
              zoom={14}
              zoomControl={false}
              style={{ width: "100%", height: "100%" }}
            >
              <TileLayer
                attribution="&copy; Esri World Imagery"
                url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              />
              {compositeState.tileUrl && (
                <TileLayer url={compositeState.tileUrl} opacity={opacity} />
              )}
              {polygonPositions && (
                <Polygon
                  positions={polygonPositions}
                  pathOptions={{
                    color: "#059669",
                    weight: 2.5,
                    fillOpacity: 0.06,
                  }}
                />
              )}
              {activePond.mode === "point" && (
                <Marker
                  position={[activePond.centroid.lat, activePond.centroid.lng]}
                  icon={pondMarkerIcon}
                />
              )}
              <ExplorerMapController
                mapRef={singleMapRef}
                bounds={activePond.bounds}
                center={activePond.centroid}
              />
            </MapContainer>

            {/* Navigation Buttons */}
            <div className="absolute top-2.5 right-2.5 z-[800] flex flex-col gap-0.5 bg-white/95 dark:bg-[#0b192b]/95 border border-slate-200 dark:border-[#1b324d] rounded-md p-0.5">
              <button
                type="button"
                onClick={() => singleMapRef.current?.zoomIn()}
                aria-label="Zoom in"
                className="p-1.5 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => singleMapRef.current?.zoomOut()}
                aria-label="Zoom out"
                className="p-1.5 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  activePond.bounds
                    ? singleMapRef.current?.fitBounds(activePond.bounds, { padding: [24, 24] })
                    : singleMapRef.current?.setView(
                        [activePond.centroid.lat, activePond.centroid.lng],
                        14
                      )
                }
                aria-label="Reset map view to pond"
                className="p-1.5 rounded hover:bg-[#f4f8f7] dark:hover:bg-[#132944] text-[#061b32] dark:text-slate-200 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Readable Color Legend */}
            <div className="absolute bottom-2.5 left-2.5 z-[800]">
              <ColorLegend indexType={indexType} visParams={compositeState.visParams} />
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Before & After Comparison */}
      {activePond && compareMode && (
        <div className="space-y-2.5">
          {compareError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-800 dark:text-red-300">
              {compareError}
            </div>
          )}

          {observedDelta != null && (
            <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#536878] dark:text-[#94b0c2]">
                Observed AOI {indexType} Median Shift (Period B minus Period A):
              </span>
              <span className="font-mono tabular-nums font-bold text-[#059669] dark:text-[#34d399]">
                {observedDelta >= 0 ? `+${observedDelta.toFixed(4)}` : observedDelta.toFixed(4)}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {[
              {
                title: `Before (${beforeRange.start_date} to ${beforeRange.end_date})`,
                comp: beforeComposite,
                loading: loadingBefore,
                mapRef: beforeMapRef,
                syncTarget: afterMapRef,
              },
              {
                title: `After (${afterRange.start_date} to ${afterRange.end_date})`,
                comp: afterComposite,
                loading: loadingAfter,
                mapRef: afterMapRef,
                syncTarget: beforeMapRef,
              },
            ].map((pane) => (
              <div
                key={pane.title}
                className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] overflow-hidden"
              >
                <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1b324d] flex items-center justify-between gap-2 text-xs bg-[#f4f8f7] dark:bg-[#081322]">
                  <span className="font-semibold text-[#061b32] dark:text-white font-mono tabular-nums">
                    {pane.title}
                  </span>
                  <span className="font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
                    {pane.loading
                      ? "Loading..."
                      : pane.comp
                        ? pane.comp.empty_period
                          ? "Empty (0 clear scenes)"
                          : `Med ${formatMetricValue(pane.comp.stats?.median, 3)} · ${pane.comp.image_count} scenes`
                        : "Click Compare Windows"}
                  </span>
                </div>

                <div className="relative h-[310px] bg-slate-100 dark:bg-[#07111e]">
                  <MapContainer
                    center={[activePond.centroid.lat, activePond.centroid.lng]}
                    zoom={14}
                    zoomControl={false}
                    style={{ width: "100%", height: "100%" }}
                  >
                    <TileLayer
                      attribution="&copy; Esri World Imagery"
                      url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                    />
                    {pane.comp?.tile_url && !pane.comp?.empty_period && (
                      <TileLayer url={resolveBackendUrl(pane.comp.tile_url)} opacity={opacity} />
                    )}
                    {polygonPositions && (
                      <Polygon
                        positions={polygonPositions}
                        pathOptions={{ color: "#059669", weight: 2, fillOpacity: 0.05 }}
                      />
                    )}
                    <ExplorerMapController
                      mapRef={pane.mapRef}
                      bounds={activePond.bounds}
                      center={activePond.centroid}
                      syncTarget={pane.syncTarget}
                    />
                  </MapContainer>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <ColorLegend
              indexType={indexType}
              visParams={afterComposite?.vis_params || beforeComposite?.vis_params}
            />
          </div>
        </div>
      )}
    </div>
  );
}
