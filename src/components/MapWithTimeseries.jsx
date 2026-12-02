import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { TopPanel } from "./TopPanel";
import { MapSection } from "./MapSection";
import { ChartModal } from "./ChartModal";
import { computeRawSeriesStats } from "../utils/timeseriesUtils";
import {
  getGeoTiffDownloadUrl,
  resolveBackendUrl,
} from "../services/api";
import {
  cachedGetComposite,
  cachedGetTimeseries,
} from "../utils/geeCache";

const DEFAULT_AOI_POLYGON = {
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

function computeGeometryCentroid(geom) {
  const ring =
    geom?.type === "Polygon"
      ? geom.coordinates?.[0]
      : geom?.type === "MultiPolygon"
        ? geom.coordinates?.[0]?.[0]
        : null;
  if (!Array.isArray(ring) || ring.length === 0) return { lat: 17.025, lng: 81.85 };
  const valid = ring.filter((c) => Array.isArray(c) && c.length >= 2);
  const unique =
    valid.length > 1 &&
    valid[0][0] === valid[valid.length - 1][0] &&
    valid[0][1] === valid[valid.length - 1][1]
      ? valid.slice(0, -1)
      : valid;
  const sumLng = unique.reduce((s, c) => s + Number(c[0]), 0);
  const sumLat = unique.reduce((s, c) => s + Number(c[1]), 0);
  return {
    lat: sumLat / unique.length,
    lng: sumLng / unique.length,
  };
}

function extractLocationFromJson(parsed) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid JSON structure.");
  }

  if (parsed.type === "FeatureCollection" && Array.isArray(parsed.features) && parsed.features.length > 0) {
    return extractLocationFromJson(parsed.features[0]);
  }

  if (parsed.type === "Feature" && parsed.geometry) {
    return extractLocationFromJson(parsed.geometry);
  }

  if (parsed.type === "Point" && Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
    const [lng, lat] = parsed.coordinates.map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { point: { lat, lng }, geometry: null };
    }
  }

  if (parsed.type === "Polygon" && Array.isArray(parsed.coordinates?.[0]) && parsed.coordinates[0].length > 0) {
    return {
      point: computeGeometryCentroid(parsed),
      geometry: parsed,
    };
  }

  if (parsed.type === "MultiPolygon" && Array.isArray(parsed.coordinates?.[0]?.[0])) {
    const ring = parsed.coordinates[0][0];
    const poly = { type: "Polygon", coordinates: [ring] };
    return {
      point: computeGeometryCentroid(poly),
      geometry: poly,
    };
  }

  if (parsed.point && typeof parsed.point === "object") {
    return extractLocationFromJson(parsed.point);
  }
  if (parsed.location && typeof parsed.location === "object") {
    return extractLocationFromJson(parsed.location);
  }

  if (Array.isArray(parsed) && parsed.length > 0) {
    if (typeof parsed[0] === "number" && typeof parsed[1] === "number") {
      const a = Number(parsed[0]);
      const b = Number(parsed[1]);
      const isLatLng = Math.abs(a) <= 90 && Math.abs(b) > 90;
      return {
        point: isLatLng ? { lat: a, lng: b } : { lat: b, lng: a },
        geometry: parsed.geometry || null,
      };
    }
    return extractLocationFromJson(parsed[0]);
  }

  const lat = Number(parsed.lat ?? parsed.latitude ?? parsed.y);
  const lng = Number(parsed.lng ?? parsed.lon ?? parsed.long ?? parsed.longitude ?? parsed.x);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    return {
      point: { lat, lng },
      geometry: parsed.geometry || null,
    };
  }

  throw new Error("Could not find valid lat/lng coordinates or GeoJSON geometry in file.");
}

export default function MapWithTimeseries() {
  const navigate = useNavigate();

  const [tileUrl, setTileUrl] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [indexType, setIndexType] = useState("NDVI");
  const [geometry, setGeometry] = useState(DEFAULT_AOI_POLYGON);
  const [analysisMode, setAnalysisMode] = useState("point"); // 'point' | 'polygon'
  const [timeseries, setTimeseries] = useState([]);
  const [stats, setStats] = useState(null);
  const [loadingTimeseries, setLoadingTimeseries] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [popupPosition, setPopupPosition] = useState(null);
  const [mapInstance, setMapInstance] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [customPopupPos, setCustomPopupPos] = useState(null);
  const [loadingComposite, setLoadingComposite] = useState(false);
  const [compositeStatus, setCompositeStatus] = useState(null);
  const [compositeVisParams, setCompositeVisParams] = useState(null);
  const [compositeDownloadUrl, setCompositeDownloadUrl] = useState(null);
  const [locationImportStatus, setLocationImportStatus] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [showAoiOnMap, setShowAoiOnMap] = useState(false);

  // Multi-year comparison & NDVI difference state
  const [compareYears, setCompareYears] = useState([]);
  const [compareSeriesMap, setCompareSeriesMap] = useState({});
  const [loadingCompare, setLoadingCompare] = useState(false);

  const popupRef = useRef(null);

  const [form, setForm] = useState({
    start_date: "2020-01-01",
    end_date: "2020-12-31",
    max_cloud: 30,
  });

  const downloadUrl = useMemo(() => {
    if (compositeStatus?.emptyPeriod || apiError) return null;
    if (compositeDownloadUrl) return compositeDownloadUrl;
    return getGeoTiffDownloadUrl({
      index: indexType,
      start_date: form.start_date,
      end_date: form.end_date,
      max_cloud: Number(form.max_cloud),
      scale: indexType === "NSMI" ? 20 : 10,
      geometry,
    });
  }, [
    compositeStatus?.emptyPeriod,
    compositeDownloadUrl,
    apiError,
    indexType,
    form.start_date,
    form.end_date,
    form.max_cloud,
    geometry,
  ]);

  // Drag handlers
  const handleMouseDown = (e) => {
    if (e.target.closest(".drag-handle")) {
      setIsDragging(true);
      const rect = popupRef.current.getBoundingClientRect();
      setDragOffset({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }
  };

  const handleMouseMove = useCallback(
    (e) => {
      if (isDragging && popupRef.current) {
        const newX = e.clientX - dragOffset.x;
        const newY = e.clientY - dragOffset.y;

        const rect = popupRef.current.getBoundingClientRect();
        const maxX = window.innerWidth - rect.width;
        const maxY = window.innerHeight - rect.height;

        setCustomPopupPos({
          x: Math.max(0, Math.min(newX, maxX)),
          y: Math.max(0, Math.min(newY, maxY)),
        });
      }
    },
    [isDragging, dragOffset]
  );

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  useEffect(() => {
    if (isDragging) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }
  }, [isDragging, handleMouseMove]);

  const getYearDateWindow = useCallback(
    (year) => {
      const targetYear = Number(year);
      const baseStartStr =
        timeseries.length > 0 && timeseries[0]?.date ? timeseries[0].date : form.start_date;
      const baseEndStr =
        timeseries.length > 0 && timeseries[timeseries.length - 1]?.date
          ? timeseries[timeseries.length - 1].date
          : form.end_date;

      const sDate = new Date(baseStartStr);
      const eDate = new Date(baseEndStr);
      const spanDays =
        !Number.isNaN(sDate.getTime()) && !Number.isNaN(eDate.getTime())
          ? (eDate.getTime() - sDate.getTime()) / 86400000
          : 365;

      if (spanDays <= 375) {
        const sYr = Number(baseStartStr.slice(0, 4));
        const eYr = Number(baseEndStr.slice(0, 4));
        const yrDelta = eYr > sYr ? eYr - sYr : 0;
        const sMd = baseStartStr.slice(5);
        const eMd = baseEndStr.slice(5);
        return {
          start_date: `${targetYear}-${sMd}`,
          end_date: `${targetYear + yrDelta}-${eMd}`,
        };
      }

      return {
        start_date: `${targetYear}-01-01`,
        end_date: `${targetYear}-12-31`,
      };
    },
    [form.start_date, form.end_date, timeseries]
  );

  const fetchCompareYearsData = useCallback(
    async (pt, yearsToFetch, modeOverride, geomOverride) => {
      const mode = modeOverride || analysisMode;
      const activeGeom = geomOverride || geometry;
      if ((!pt && !activeGeom) || yearsToFetch.length === 0) return;

      setLoadingCompare(true);
      try {
        const entries = await Promise.all(
          yearsToFetch.map(async (yr) => {
            const win = getYearDateWindow(yr);
            const payload =
              mode === "polygon" && activeGeom
                ? {
                    geometry: activeGeom,
                    start_date: win.start_date,
                    end_date: win.end_date,
                    max_cloud: Number(form.max_cloud),
                    index_type: indexType,
                  }
                : {
                    point: { lat: pt.lat, lng: pt.lng },
                    start_date: win.start_date,
                    end_date: win.end_date,
                    max_cloud: Number(form.max_cloud),
                    index_type: indexType,
                  };
            const json = await cachedGetTimeseries(payload);
            return [yr, json.success && Array.isArray(json.data) ? json.data : []];
          })
        );
        setCompareSeriesMap((prev) => {
          const next = { ...prev };
          for (const [yr, data] of entries) {
            next[yr] = data;
          }
          return next;
        });
      } catch (err) {
        setApiError(err instanceof Error ? err.message : "Failed to fetch multi-year comparison.");
      } finally {
        setLoadingCompare(false);
      }
    },
    [analysisMode, geometry, form.max_cloud, indexType, getYearDateWindow]
  );

  const fetchTimeseries = async (
    latlng,
    customAnchorPoint = null,
    preserveImportedGeometry = false,
    forcePolygonMode = false,
    explicitGeometry = null
  ) => {
    const activeGeom = explicitGeometry || geometry;
    const nextMode = forcePolygonMode && activeGeom ? "polygon" : "point";

    setAnalysisMode(nextMode);
    setSelectedPoint(latlng);
    setShowModal(true);
    setCustomPopupPos(null);
    setApiError(null);
    setLoadingTimeseries(true);

    if (!preserveImportedGeometry && !forcePolygonMode) {
      const delta = 0.05;
      const minLng = Number((latlng.lng - delta).toFixed(5));
      const minLat = Number((latlng.lat - delta).toFixed(5));
      const maxLng = Number((latlng.lng + delta).toFixed(5));
      const maxLat = Number((latlng.lat + delta).toFixed(5));
      setGeometry({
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
      });
      setCompositeDownloadUrl(null);
      setShowAoiOnMap(true);
    }

    if (customAnchorPoint) {
      setPopupPosition(customAnchorPoint);
    } else if (mapInstance) {
      const point = mapInstance.latLngToContainerPoint(latlng);
      setPopupPosition({ x: point.x, y: point.y });
    }

    const payload =
      nextMode === "polygon" && activeGeom
        ? {
            geometry: activeGeom,
            start_date: form.start_date,
            end_date: form.end_date,
            max_cloud: Number(form.max_cloud),
            index_type: indexType,
          }
        : {
            point: { lat: latlng.lat, lng: latlng.lng },
            start_date: form.start_date,
            end_date: form.end_date,
            max_cloud: Number(form.max_cloud),
            index_type: indexType,
          };

    try {
      const data = await cachedGetTimeseries(payload);
      if (!data.success) {
        throw new Error(data.error || "Timeseries fetch failed");
      }

      const series = Array.isArray(data.data) ? data.data : [];
      setTimeseries(series);
      setCompareSeriesMap({});

      const statKey = indexType === "TRUE_COLOR" ? "NDVI" : indexType;
      const localRawStats = computeRawSeriesStats(series, statKey);
      const serverStats =
        (statKey === "NDWI"
          ? data.ndwi_stats
          : statKey === "NSMI"
            ? data.nsmi_stats
            : data.ndvi_stats) ||
        data.stats ||
        {};
      const meanVal = serverStats.mean ?? localRawStats.mean;

      setStats({
        indexKey: statKey,
        mean: meanVal,
        median: serverStats.median ?? localRawStats.median,
        min: serverStats.min ?? localRawStats.min,
        max: serverStats.max ?? localRawStats.max,
        valid_pixel_count: serverStats.valid_pixel_count ?? localRawStats.valid_pixel_count,
        observation_count: serverStats.observation_count ?? localRawStats.observation_count,
        total_observation_count:
          serverStats.total_observation_count ?? localRawStats.total_observation_count,
        missing_count:
          serverStats.missing_observation_count ?? localRawStats.missing_count,
        avg_ndvi: meanVal != null ? Number(meanVal).toFixed(4) : "--",
        emptyPeriod: Boolean(data.empty_period),
        mode: data.mode || nextMode,
      });

      if (compareYears.length > 0) {
        fetchCompareYearsData(latlng, compareYears, nextMode, activeGeom);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load Google Earth Engine time series.";
      setApiError(msg);
      setTimeseries([]);
      setStats(null);
      setLocationImportStatus({ type: "err", message: msg });
    } finally {
      setLoadingTimeseries(false);
    }
  };

  const fetchComposite = async () => {
    setLoadingComposite(true);
    setApiError(null);
    try {
      const compositePromise = cachedGetComposite({
        geometry,
        start_date: form.start_date,
        end_date: form.end_date,
        max_cloud: Number(form.max_cloud),
        index_type: indexType,
        scale: indexType === "NSMI" ? 20 : 10,
      });

      const timeseriesPromise = selectedPoint
        ? fetchTimeseries(
            selectedPoint,
            popupPosition,
            true,
            analysisMode === "polygon",
            geometry
          )
        : Promise.resolve();

      const [data] = await Promise.all([compositePromise, timeseriesPromise]);

      if (!data.success) {
        throw new Error(data.error || "Composite load failed");
      }

      setTileUrl(data.empty_period ? null : data.tile_url);
      setCompositeDownloadUrl(
        data.empty_period ? null : resolveBackendUrl(data.download_url)
      );
      setCompositeVisParams(data.vis_params || null);
      setShowAoiOnMap(true);
      setCompositeStatus({
        index: data.index_type,
        dateRange: data.date_range,
        imageCount: data.image_count,
        totalSceneCount: data.total_scene_count ?? data.image_count,
        emptyPeriod: Boolean(data.empty_period),
        nativeResolutionM: data.native_resolution_m ?? (data.index_type === "NSMI" ? 20 : 10),
        stats: data.stats || null,
        pipeline: data.pipeline || null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Composite load failed";
      setTileUrl(null);
      setCompositeStatus(null);
      setCompositeVisParams(null);
      setCompositeDownloadUrl(null);
      setApiError(msg);
      setLocationImportStatus({ type: "err", message: msg });
    } finally {
      setLoadingComposite(false);
    }
  };

  const handleAnalyzePolygon = async () => {
    const centroid = computeGeometryCentroid(geometry);
    let anchor = {
      x: Math.round(window.innerWidth * 0.45),
      y: Math.round(window.innerHeight * 0.35),
    };
    if (mapInstance) {
      mapInstance.flyTo([centroid.lat, centroid.lng], Math.max(mapInstance.getZoom(), 12), {
        duration: 0.6,
      });
      const size = mapInstance.getSize();
      anchor = { x: Math.round(size.x * 0.5), y: Math.round(size.y * 0.5) };
    }
    setShowAoiOnMap(true);
    await fetchTimeseries(centroid, anchor, true, true, geometry);
  };

  const toggleCompareYear = async (year) => {
    const yr = Number(year);
    if (compareYears.includes(yr)) {
      setCompareYears((prev) => prev.filter((y) => y !== yr));
      return;
    }
    const nextYears = [...compareYears, yr];
    setCompareYears(nextYears);
    if ((selectedPoint || geometry) && !compareSeriesMap[yr]) {
      await fetchCompareYearsData(selectedPoint, [yr], analysisMode, geometry);
    }
  };

  const clearCompareYears = () => {
    setCompareYears([]);
  };

  const handleImportLocationJson = async (file) => {
    try {
      setApiError(null);
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { point, geometry: importedGeom } = extractLocationFromJson(parsed);

      let nextGeom = null;
      if (importedGeom) {
        nextGeom = importedGeom;
        setGeometry(importedGeom);
      } else {
        const delta = 0.05;
        const minLng = Number((point.lng - delta).toFixed(5));
        const minLat = Number((point.lat - delta).toFixed(5));
        const maxLng = Number((point.lng + delta).toFixed(5));
        const maxLat = Number((point.lat + delta).toFixed(5));
        nextGeom = {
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
        setGeometry(nextGeom);
      }
      setCompositeDownloadUrl(null);

      let anchor = {
        x: Math.round(window.innerWidth * 0.45),
        y: Math.round(window.innerHeight * 0.35),
      };
      if (mapInstance) {
        mapInstance.flyTo([point.lat, point.lng], Math.max(mapInstance.getZoom(), 13), {
          duration: 0.7,
        });
        const size = mapInstance.getSize();
        anchor = { x: Math.round(size.x * 0.5), y: Math.round(size.y * 0.5) };
      }

      setShowAoiOnMap(true);
      setLocationImportStatus({
        type: "ok",
        message: importedGeom
          ? `Loaded GeoJSON Polygon (${point.lat.toFixed(4)}°N, ${point.lng.toFixed(4)}°E) from ${file.name}`
          : `Selected ${point.lat.toFixed(4)}°N, ${point.lng.toFixed(4)}°E from ${file.name}`,
      });

      await fetchTimeseries(point, anchor, Boolean(importedGeom), Boolean(importedGeom), nextGeom);
    } catch (err) {
      setLocationImportStatus({
        type: "err",
        message: err instanceof Error ? err.message : "Could not parse location .json file.",
      });
    }
  };

  const exportToPhenology = async () => {
    try {
      setApiError(null);
      let dataToExport = Array.isArray(timeseries) && timeseries.length > 0 ? timeseries : [];
      const pt = selectedPoint || computeGeometryCentroid(geometry);

      if (!dataToExport.length) {
        const payload =
          analysisMode === "polygon" && geometry
            ? {
                geometry,
                start_date: form.start_date,
                end_date: form.end_date,
                max_cloud: Number(form.max_cloud),
                index_type: indexType,
              }
            : {
                point: pt,
                start_date: form.start_date,
                end_date: form.end_date,
                max_cloud: Number(form.max_cloud),
                index_type: indexType,
              };
        const json = await cachedGetTimeseries(payload);
        if (!json.success || !Array.isArray(json.data) || json.data.length === 0) {
          throw new Error(json.error || "No satellite time-series observations available to export.");
        }
        dataToExport = json.data;
      }

      localStorage.setItem(
        "exported_phenology_data",
        JSON.stringify({
          data: dataToExport,
          point: pt,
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to export Sentinel-2 time series.";
      setApiError(msg);
      setLocationImportStatus({ type: "err", message: msg });
    }
  };

  const closeModal = () => {
    setShowModal(false);
    setCustomPopupPos(null);
  };

  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen);
  };

  const getPopupStyle = () => {
    if (customPopupPos) {
      return {
        left: `${customPopupPos.x}px`,
        top: `${customPopupPos.y}px`,
      };
    }

    if (popupPosition) {
      const leftPosition =
        popupPosition.x > window.innerWidth / 2
          ? Math.max(16, popupPosition.x - 520)
          : Math.min(window.innerWidth - 500, popupPosition.x + 64);
      const topPosition = Math.max(
        16,
        Math.min(popupPosition.y - 180, window.innerHeight - 620)
      );

      return {
        left: `${Math.max(16, leftPosition)}px`,
        top: `${topPosition}px`,
      };
    }

    return {};
  };

  return (
    <div
      style={{
        width: "100%",
        minHeight: "calc(100vh - 70px)",
        marginTop: "70px",
        fontFamily: "'Plus Jakarta Sans', Arial, sans-serif",
        background: "#f4f8f7",
        overflowX: "hidden",
        overflowY: "visible",
        position: "relative",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <style>{`
        @keyframes slideInFromTop {
          from { opacity: 0; transform: translateY(-12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes geniePopup {
          0% { opacity: 0; transform: scale(0.92) translateY(16px); }
          100% { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes dashAnimation {
          to { stroke-dashoffset: -10; }
        }
        .drag-handle {
          cursor: move;
          user-select: none;
        }
        .drag-handle:active {
          cursor: grabbing;
        }
      `}</style>

      <TopPanel
        form={form}
        setForm={setForm}
        indexType={indexType}
        setIndexType={setIndexType}
        fetchComposite={fetchComposite}
        loadingComposite={loadingComposite}
        compositeStatus={compositeStatus}
        downloadUrl={downloadUrl}
        exportToPhenology={exportToPhenology}
        onImportLocationJson={handleImportLocationJson}
        onAnalyzePolygon={handleAnalyzePolygon}
        loadingTimeseries={loadingTimeseries}
        locationImportStatus={locationImportStatus}
        apiError={apiError}
      />

      <MapSection
        tileUrl={tileUrl}
        compositeStatus={compositeStatus}
        compositeVisParams={compositeVisParams}
        geometry={showAoiOnMap ? geometry : null}
        selectedPoint={selectedPoint}
        analysisMode={analysisMode}
        indexType={indexType}
        fetchTimeseries={fetchTimeseries}
        setMapInstance={setMapInstance}
        showModal={showModal}
        isFullscreen={isFullscreen}
        popupPosition={popupPosition}
        popupRef={popupRef}
        isDragging={isDragging}
        handleMouseDown={handleMouseDown}
        customPopupPos={customPopupPos}
        getPopupStyle={getPopupStyle}
        closeModal={closeModal}
        toggleFullscreen={toggleFullscreen}
        timeseries={timeseries}
        loadingTimeseries={loadingTimeseries}
        apiError={apiError}
        stats={stats}
        form={form}
        compareYears={compareYears}
        compareSeriesMap={compareSeriesMap}
        toggleCompareYear={toggleCompareYear}
        clearCompareYears={clearCompareYears}
        loadingCompare={loadingCompare}
      />

      <ChartModal
        showModal={showModal}
        isFullscreen={isFullscreen}
        selectedPoint={selectedPoint}
        analysisMode={analysisMode}
        timeseries={timeseries}
        stats={stats}
        apiError={apiError}
        toggleFullscreen={toggleFullscreen}
        closeModal={closeModal}
        exportToPhenology={exportToPhenology}
        form={form}
        compareYears={compareYears}
        compareSeriesMap={compareSeriesMap}
        toggleCompareYear={toggleCompareYear}
        clearCompareYears={clearCompareYears}
        loadingCompare={loadingCompare}
      />
    </div>
  );
}
