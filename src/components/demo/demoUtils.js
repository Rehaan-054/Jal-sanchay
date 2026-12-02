import L from "leaflet";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";

export const pondMarkerIcon = L.icon({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

export const INDEX_LAYER_META = {
  NDVI: {
    id: "NDVI",
    label: "NDVI",
    fullName: "Normalized Difference Vegetation Index",
    resolution: "10m (VNIR B8/B4)",
    formula: "(B8 - B4) / (B8 + B4)",
    defaultLegend: {
      min: -0.2,
      max: 0.9,
      palette: ["#9e2a2b", "#e07a5f", "#f2cc8f", "#a6d96a", "#2d9b6f", "#0f5132"],
    },
  },
  NDWI: {
    id: "NDWI",
    label: "NDWI",
    fullName: "McFeeters Water Index",
    resolution: "10m (VNIR B3/B8)",
    formula: "(B3 - B8) / (B3 + B8)",
    defaultLegend: {
      min: -0.5,
      max: 0.6,
      palette: ["#8c510a", "#dfc27d", "#c7eae5", "#35978f", "#0369a1"],
    },
  },
  NSMI: {
    id: "NSMI",
    label: "NSMI",
    fullName: "Shortwave Surface/Canopy Moisture Proxy",
    resolution: "20m (SWIR B11/B12)",
    formula: "(B11 - B12) / (B11 + B12)",
    defaultLegend: {
      min: -0.2,
      max: 0.85,
      palette: ["#b45309", "#fcd34d", "#2dd4bf", "#0284c7"],
    },
  },
  TRUE_COLOR: {
    id: "TRUE_COLOR",
    label: "True Color",
    fullName: "Sentinel-2 Natural Color RGB",
    resolution: "10m (B4, B3, B2)",
    formula: "RGB [B4, B3, B2]",
    defaultLegend: null,
  },
};

export function formatMetricValue(val, digits = 4) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) {
    return "Missing / Masked";
  }
  return Number(val).toFixed(digits);
}

export function getLatestValidObservation(series = []) {
  if (!Array.isArray(series) || series.length === 0) return null;
  for (let i = series.length - 1; i >= 0; i--) {
    const row = series[i];
    if (
      row &&
      (typeof row.NDVI === "number" ||
        typeof row.NDWI === "number" ||
        typeof row.NSMI === "number")
    ) {
      return row;
    }
  }
  return null;
}
