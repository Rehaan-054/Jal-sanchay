/**
 * api.js — Shared API client for Jal Sanchay (Auth + Google Earth Engine Flask backend + AI).
 *
 * Uses VITE_BACKEND_URL as the configurable backend base URL for all pages.
 * Never silently falls back to synthetic satellite data when the GEE backend is unavailable.
 */

import axios from "axios";
import { auth } from "../firebase";

const rawBaseUrl = (import.meta.env.VITE_BACKEND_URL || "").trim().replace(/\/+$/, "");
export const BACKEND_URL = rawBaseUrl;

const api = axios.create({
  baseURL: BACKEND_URL,
  headers: { "Content-Type": "application/json" },
});

// ── Request interceptor: attach verified Firebase ID token when signed in ─────
api.interceptors.request.use(
  async (config) => {
    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const token = await currentUser.getIdToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      } catch {
        // proceed without token if unavailable
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ── Response interceptor ──────────────────────────────────────────────────────
api.interceptors.response.use(
  (response) => {
    if (typeof response.data === "string" && response.data.trim().startsWith("<")) {
      return Promise.reject(
        new Error("Satellite API returned HTML instead of JSON. Ensure the Express backend server is running.")
      );
    }
    return response;
  },
  (error) => {
    const message =
      error.response?.data?.error ||
      error.response?.data?.message ||
      error.message ||
      "Request failed";
    return Promise.reject(new Error(message));
  }
);

export function resolveBackendUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const cleanPath = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  return `${BACKEND_URL}${cleanPath}`;
}

export function getGeoTiffDownloadUrl({
  index = "NDVI",
  start_date,
  end_date,
  max_cloud = 30,
  scale,
  geometry,
  bbox,
}) {
  if (!start_date || !end_date) return null;
  const params = new URLSearchParams();
  params.set("index", String(index).toUpperCase());
  params.set("start_date", start_date);
  params.set("end_date", end_date);
  params.set("max_cloud", String(max_cloud ?? 30));
  if (scale) params.set("scale", String(scale));

  if (geometry) {
    params.set("geometry", typeof geometry === "string" ? geometry : JSON.stringify(geometry));
  } else if (bbox) {
    params.set("min_lng", String(bbox.minLng));
    params.set("min_lat", String(bbox.minLat));
    params.set("max_lng", String(bbox.maxLng));
    params.set("max_lat", String(bbox.maxLat));
  } else {
    return null;
  }

  return resolveBackendUrl(`/api/download/geotiff?${params.toString()}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Real Google Earth Engine Satellite Endpoints (Single Source of Truth)
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/health */
export const checkHealth = () =>
  api.get("/api/health").then((r) => r.data);

/** POST /api/composite */
export const getComposite = (payload) =>
  api.post("/api/composite", payload).then((r) => r.data);

/** POST /api/timeseries */
export const getTimeseries = (payload) =>
  api.post("/api/timeseries", payload).then((r) => r.data);

/** POST /api/pond/analyze */
export const analyzePondAndLandCover = (payload) =>
  api.post("/api/pond/analyze", payload).then((r) => r.data);

// ─────────────────────────────────────────────────────────────────────────────
// Non-Satellite RAG / Phenology AI Endpoints
// ─────────────────────────────────────────────────────────────────────────────

/** POST /api/analyze */
export const analyzeRag = (payload) =>
  api.post("/api/analyze", payload).then((r) => r.data);

/** POST /api/chat */
export const chatRag = (payload) =>
  api.post("/api/chat", payload).then((r) => r.data);

/** POST /api/phenology/impact-summary (Express Gemini synthesizer on same origin) */
export async function getPhenologyImpactSummary(payload) {
  const res = await fetch("/api/phenology/impact-summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Impact summary error (${res.status})`);
  }
  return json;
}

export default api;
