import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, TileLayer, Polygon, Marker, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  Search,
  Upload,
  Trash2,
  MapPin,
  Droplets,
  Sprout,
  Layers,
  LineChart,
  RefreshCw,
} from "lucide-react";
import { geometryToLeafletPositions, formatArea } from "../../utils/geometryUtils";
import { formatMetricValue, pondMarkerIcon } from "./demoUtils";

function FitPondBounds({ pond }) {
  const map = useMap();
  useEffect(() => {
    if (!pond) return;
    if (pond.mode === "polygon" && pond.bounds) {
      map.fitBounds(pond.bounds, { padding: [24, 24], maxZoom: 16, animate: false });
    } else if (pond.centroid) {
      map.setView([pond.centroid.lat, pond.centroid.lng], 14, { animate: false });
    }
  }, [map, pond]);
  return null;
}

export default function DemoFarmPonds({
  ponds,
  activePond,
  onSelectPond,
  onRemovePond,
  onImportGeoJson,
  timeseries,
  seriesStats,
  compositeTileUrl,
  loadingSeries,
  pondZonalResult,
  loadingPondZonal,
  pondZonalError,
  onRunPondZonal,
  onNavigateTab,
  onExportPhenology,
}) {
  const fileInputRef = useRef(null);
  const [search, setSearch] = useState("");
  const [showOverlay, setShowOverlay] = useState(true);

  const filteredPonds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ponds;
    return ponds.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.source || "").toLowerCase().includes(q) ||
        `${p.centroid?.lat},${p.centroid?.lng}`.includes(q)
    );
  }, [ponds, search]);

  const polygonPositions = useMemo(
    () => (activePond?.geometry ? geometryToLeafletPositions(activePond.geometry) : null),
    [activePond?.geometry]
  );

  const areaInfo = formatArea(activePond?.areaSqM);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-2.5 items-start">
      {/* Left: Registered Farm Ponds List */}
      <aside className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] overflow-hidden">
        <div className="p-3 border-b border-slate-200 dark:border-[#1b324d] space-y-2 bg-[#f4f8f7] dark:bg-[#081322]">
          <div className="flex items-center justify-between gap-2">
            <h2
              className="text-sm font-bold text-[#061b32] dark:text-white m-0"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Farm Ponds ({ponds.length})
            </h2>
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
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#061b32] hover:bg-[#0b4d78] dark:bg-[#bdeec8] dark:text-[#061b32] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>Import GeoJSON</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#536878] dark:text-[#94b0c2] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter ponds or coords..."
              className="w-full pl-8 pr-2.5 py-1 rounded-md border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#07111e] text-xs text-[#061b32] dark:text-slate-100 focus:outline-none focus:border-[#0b4d78]"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-[#1b324d] max-h-[460px] overflow-y-auto">
          {filteredPonds.length === 0 ? (
            <div className="p-3.5 text-xs text-[#536878] dark:text-[#94b0c2] leading-relaxed">
              {ponds.length === 0
                ? "No farm ponds registered yet. Import GeoJSON or draw a pond boundary in Overview."
                : "No ponds match your search filter."}
            </div>
          ) : (
            filteredPonds.map((pond) => {
              const selected = activePond?.id === pond.id;
              const pondArea = formatArea(pond.areaSqM);
              return (
                <div
                  key={pond.id}
                  className={`flex items-start justify-between gap-2 px-3 py-2.5 transition-colors ${
                    selected
                      ? "bg-[#e8f4fa] dark:bg-[#0d2842]"
                      : "hover:bg-[#f4f8f7] dark:hover:bg-[#0f2238]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPond(pond)}
                    className="flex-1 text-left min-w-0 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[#061b32] dark:text-white truncate">
                      {pond.name}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] mt-0.5">
                      {pond.centroid
                        ? `${pond.centroid.lat.toFixed(4)}°N, ${pond.centroid.lng.toFixed(4)}°E`
                        : "--"}{" "}
                      · {pondArea.primary}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemovePond(pond.id)}
                    aria-label={`Remove ${pond.name}`}
                    className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right: Dedicated Pond Details View */}
      <section className="rounded-lg border border-slate-200 dark:border-[#1b324d] bg-white dark:bg-[#0b192b] p-3.5 space-y-3">
        {!activePond ? (
          <div className="py-8 text-center space-y-1.5">
            <MapPin className="w-5 h-5 text-[#0b4d78] dark:text-[#7dd3fc] mx-auto" />
            <div
              className="text-sm font-bold text-[#061b32] dark:text-white"
              style={{ fontFamily: "Georgia, serif" }}
            >
              Select a Farm Pond to Inspect Details
            </div>
            <p className="text-xs text-[#536878] dark:text-[#94b0c2] max-w-md mx-auto m-0">
              View exact polygon geometry, composite overlay, historical NDVI/NDWI/NSMI metrics,
              and acquisition availability logs.
            </p>
          </div>
        ) : (
          <>
            {/* Pond Details Header */}
            <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-[#1b324d]">
              <div>
                <div className="text-[11px] text-[#536878] dark:text-[#94b0c2]">
                  Pond Details · {activePond.source}
                </div>
                <h2
                  className="text-base font-bold text-[#061b32] dark:text-white m-0"
                  style={{ fontFamily: "Georgia, serif" }}
                >
                  {activePond.name}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[#536878] dark:text-[#94b0c2] mt-0.5">
                  <span>
                    {activePond.centroid.lat.toFixed(5)}°N, {activePond.centroid.lng.toFixed(5)}°E
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{areaInfo.primary}</span>
                  {activePond.perimeterM != null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Perimeter {Math.round(activePond.perimeterM).toLocaleString()} m</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onNavigateTab("explorer")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#1b324d] text-xs font-semibold text-[#061b32] dark:text-slate-200 hover:border-[#0b4d78] cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-[#0b4d78] dark:text-[#7dd3fc]" />
                  <span>Explorer</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab("timeseries")}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#1b324d] text-xs font-semibold text-[#061b32] dark:text-slate-200 hover:border-[#0b4d78] cursor-pointer"
                >
                  <LineChart className="w-3.5 h-3.5 text-[#0b4d78] dark:text-[#7dd3fc]" />
                  <span>Time-Series</span>
                </button>
                <button
                  type="button"
                  onClick={onExportPhenology}
                  disabled={!timeseries.length}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Sprout className="w-3.5 h-3.5" />
                  <span>Phenology</span>
                </button>
              </div>
            </div>

            {/* Boundary Map + Historical Index Summary */}
            <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_1fr] gap-3 items-start">
              <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] overflow-hidden relative h-[230px] bg-slate-100 dark:bg-[#07111e]">
                <MapContainer
                  key={activePond.id}
                  center={[activePond.centroid.lat, activePond.centroid.lng]}
                  zoom={14}
                  zoomControl={true}
                  style={{ width: "100%", height: "100%" }}
                >
                  <FitPondBounds pond={activePond} />
                  <TileLayer
                    attribution="&copy; Esri"
                    url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                  />
                  {showOverlay && compositeTileUrl && (
                    <TileLayer url={compositeTileUrl} opacity={0.78} />
                  )}
                  {polygonPositions && (
                    <Polygon
                      positions={polygonPositions}
                      pathOptions={{
                        color: "#059669",
                        weight: 2.5,
                        fillColor: "#059669",
                        fillOpacity: 0.16,
                      }}
                    />
                  )}
                  {activePond.mode === "point" && (
                    <Marker
                      position={[activePond.centroid.lat, activePond.centroid.lng]}
                      icon={pondMarkerIcon}
                    />
                  )}
                </MapContainer>
                {compositeTileUrl && (
                  <button
                    type="button"
                    onClick={() => setShowOverlay((v) => !v)}
                    className="absolute bottom-2 left-2 z-[800] px-2 py-0.5 rounded bg-white/95 dark:bg-[#0b192b]/95 border border-slate-200 dark:border-[#1b324d] text-[11px] font-semibold text-[#061b32] dark:text-slate-100 cursor-pointer"
                  >
                    {showOverlay ? "Hide Layer" : "Show Layer"}
                  </button>
                )}
              </div>

              {/* Historical Indices & Zonal Summary */}
              <div className="space-y-2.5">
                <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
                      <tr>
                        <th className="text-left font-semibold px-2.5 py-1.5">Index</th>
                        <th className="text-right font-semibold px-2.5 py-1.5">Mean</th>
                        <th className="text-right font-semibold px-2.5 py-1.5">Median</th>
                        <th className="text-right font-semibold px-2.5 py-1.5">Range</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
                      {[
                        { name: "NDVI (10m)", s: seriesStats?.ndvi },
                        { name: "NDWI (10m)", s: seriesStats?.ndwi },
                        { name: "NSMI (20m)", s: seriesStats?.nsmi },
                      ].map((row) => (
                        <tr key={row.name}>
                          <td className="px-2.5 py-1.5 font-sans font-semibold text-[#061b32] dark:text-white">
                            {row.name}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-[#059669] dark:text-[#34d399] font-semibold">
                            {formatMetricValue(row.s?.mean, 3)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-[#536878] dark:text-[#94b0c2]">
                            {formatMetricValue(row.s?.median, 3)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-[#536878] dark:text-[#94b0c2]">
                            {row.s?.min != null && row.s?.max != null
                              ? `${Number(row.s.min).toFixed(2)}..${Number(row.s.max).toFixed(2)}`
                              : "Missing"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pond Core vs Surrounding Land Check */}
                <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] p-2.5 space-y-1.5 text-xs bg-[#f4f8f7] dark:bg-[#07111e]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#061b32] dark:text-white">
                      ESA WorldCover &amp; Zonal Metrics
                    </span>
                    <button
                      type="button"
                      onClick={() => onRunPondZonal(35, 200)}
                      disabled={loadingPondZonal}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0b4d78] hover:bg-[#061b32] dark:bg-[#0284c7] text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {loadingPondZonal ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Droplets className="w-3 h-3" />
                      )}
                      <span>{pondZonalResult ? "Refresh Zone" : "Run Zone Analysis"}</span>
                    </button>
                  </div>

                  {pondZonalError && (
                    <div className="text-red-700 dark:text-red-400">{pondZonalError}</div>
                  )}

                  {pondZonalResult?.landcover_esa_worldcover?.classes && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#536878] dark:text-[#94b0c2]">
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
              </div>
            </div>

            {/* Available Observations Log Table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#061b32] dark:text-white">
                  Available Sentinel-2 Observations ({timeseries.length})
                </span>
                {loadingSeries && (
                  <span className="text-[#536878] dark:text-[#94b0c2]">Loading observations...</span>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#1b324d] overflow-x-auto max-h-[250px] overflow-y-auto">
                {timeseries.length === 0 ? (
                  <div className="p-4 text-center text-xs text-[#536878] dark:text-[#94b0c2]">
                    {loadingSeries
                      ? "Fetching Sentinel-2 acquisitions from Google Earth Engine..."
                      : "No backend observations returned for this pond and date window."}
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-[#f4f8f7] dark:bg-[#081322] text-[#536878] dark:text-[#94b0c2] border-b border-slate-200 dark:border-[#1b324d]">
                      <tr>
                        <th className="text-left font-semibold px-3 py-1.5">Date</th>
                        <th className="text-right font-semibold px-3 py-1.5">NDVI</th>
                        <th className="text-right font-semibold px-3 py-1.5">NDWI</th>
                        <th className="text-right font-semibold px-3 py-1.5">NSMI</th>
                        <th className="text-right font-semibold px-3 py-1.5">Cloud %</th>
                        <th className="text-right font-semibold px-3 py-1.5">Px (10m)</th>
                        <th className="text-left font-semibold px-3 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1b324d] font-mono tabular-nums">
                      {timeseries.map((row, idx) => (
                        <tr
                          key={`${row.date}-${idx}`}
                          className="hover:bg-[#f4f8f7] dark:hover:bg-[#0f2238]"
                        >
                          <td className="px-3 py-1.5 text-[#061b32] dark:text-white whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {row.NDVI != null ? Number(row.NDVI).toFixed(4) : "Masked"}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {row.NDWI != null ? Number(row.NDWI).toFixed(4) : "Masked"}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {row.NSMI != null ? Number(row.NSMI).toFixed(4) : "Masked"}
                          </td>
                          <td className="px-3 py-1.5 text-right text-[#536878] dark:text-[#94b0c2]">
                            {row.cloud_pct != null ? `${row.cloud_pct}%` : "--"}
                          </td>
                          <td className="px-3 py-1.5 text-right text-[#536878] dark:text-[#94b0c2]">
                            {row.valid_pixel_count_10m ?? row.valid_pixel_count ?? 0}
                          </td>
                          <td className="px-3 py-1.5 font-sans text-[#536878] dark:text-[#94b0c2]">
                            {row.valid
                              ? "Clear (SCL 4,5,6)"
                              : row.mask_reason || "Cloud-masked / Missing"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
