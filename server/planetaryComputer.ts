import type express from 'express';

const PC_STAC_URL = 'https://planetarycomputer.microsoft.com/api/stac/v1';
const PC_DATA_URL = 'https://planetarycomputer.microsoft.com/api/data/v1';
const S2_COLLECTION = 'sentinel-2-l2a';
const WORLDCOVER_COLLECTION = 'esa-worldcover';

interface CacheEntry<T> {
  value: T;
  ts: number;
}

const CACHE_TTL_MS = 20 * 60 * 1000;
const MAX_CACHE_SIZE = 1200;
const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

function getCached<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry.value as T;
}

function setCached<T>(key: string, value: T): void {
  if (memoryCache.size >= MAX_CACHE_SIZE) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { value, ts: Date.now() });
}

async function coalesceInflight<T>(key: string, worker: () => Promise<T>): Promise<T> {
  const cached = getCached<T>(key);
  if (cached !== null) return cached;

  const existing = inflightRequests.get(key);
  if (existing) return existing as Promise<T>;

  const promise = worker()
    .then((result) => {
      setCached(key, result);
      return result;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, promise);
  return promise;
}

interface GeoJsonGeometry {
  type: string;
  coordinates: unknown;
}

interface StacFeature {
  id: string;
  properties: Record<string, unknown>;
  bbox?: number[];
  geometry?: GeoJsonGeometry;
  assets?: Record<string, { href?: string }>;
}

const INDEX_METADATA: Record<
  string,
  {
    formula: string;
    native_resolution_m: number;
    vis_params: { min?: number; max?: number; palette?: string[] };
  }
> = {
  NDVI: {
    formula: '(B8 - B4) / (B8 + B4)',
    native_resolution_m: 10,
    vis_params: {
      min: -0.2,
      max: 0.9,
      palette: ['#9e2a2b', '#e07a5f', '#f2cc8f', '#a6d96a', '#2d9b6f', '#0f5132'],
    },
  },
  NDWI: {
    formula: '(B3 - B8) / (B3 + B8)',
    native_resolution_m: 10,
    vis_params: {
      min: -0.5,
      max: 0.6,
      palette: ['#8c510a', '#dfc27d', '#c7eae5', '#35978f', '#0369a1'],
    },
  },
  NSMI: {
    formula: '(B11 - B12) / (B11 + B12)',
    native_resolution_m: 20,
    vis_params: {
      min: -0.2,
      max: 0.85,
      palette: ['#b45309', '#fcd34d', '#2dd4bf', '#0284c7'],
    },
  },
  TRUE_COLOR: {
    formula: '[B4, B3, B2]',
    native_resolution_m: 10,
    vis_params: { min: 0, max: 3000 },
  },
};

const WORLDCOVER_LABELS: Record<number, string> = {
  10: 'Tree cover',
  20: 'Shrubland',
  30: 'Grassland',
  40: 'Cropland',
  50: 'Built-up',
  60: 'Bare / sparse vegetation',
  70: 'Snow and ice',
  80: 'Permanent water bodies',
  90: 'Herbaceous wetland',
  95: 'Mangroves',
  100: 'Moss and lichen',
};

function validateDateRange(startDate: string, endDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return false;
  }
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  return !Number.isNaN(s) && !Number.isNaN(e) && s <= e;
}

function normalizeGeometry(raw: unknown): GeoJsonGeometry | null {
  if (!raw) return null;
  let obj = raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features) && obj.features.length > 0) {
    return normalizeGeometry(obj.features[0]);
  }
  if (obj.type === 'Feature' && obj.geometry) {
    return normalizeGeometry(obj.geometry);
  }
  if (typeof obj.type === 'string' && obj.coordinates) {
    return { type: obj.type, coordinates: obj.coordinates };
  }
  return null;
}

function extractPoints(coords: unknown, out: Array<[number, number]>) {
  if (!Array.isArray(coords)) return;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    out.push([coords[0], coords[1]]);
    return;
  }
  for (const child of coords) {
    extractPoints(child, out);
  }
}

function geometryBbox(geom: GeoJsonGeometry): [number, number, number, number] {
  const pts: Array<[number, number]> = [];
  extractPoints(geom.coordinates, pts);
  if (pts.length === 0) return [0, 0, 0, 0];
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of pts) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  if (geom.type === 'Point' || (maxLng - minLng < 0.0002 && maxLat - minLat < 0.0002)) {
    const pad = 0.004;
    return [minLng - pad, minLat - pad, maxLng + pad, maxLat + pad];
  }
  return [minLng, minLat, maxLng, maxLat];
}

function geometryCentroid(geom: GeoJsonGeometry): { lat: number; lng: number } {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
    return {
      lng: Number(geom.coordinates[0]),
      lat: Number(geom.coordinates[1]),
    };
  }
  const [minLng, minLat, maxLng, maxLat] = geometryBbox(geom);
  return {
    lng: (minLng + maxLng) / 2,
    lat: (minLat + maxLat) / 2,
  };
}

function circleRing(lng: number, lat: number, radiusM: number, steps = 24, ccw = true): number[][] {
  const dLat = radiusM / 111320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusM / (111320 * cosLat);
  const ring: number[][] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (2 * Math.PI * (ccw ? i : steps - i)) / steps;
    ring.push([
      Number((lng + dLng * Math.cos(angle)).toFixed(6)),
      Number((lat + dLat * Math.sin(angle)).toFixed(6)),
    ]);
  }
  ring.push([...ring[0]]);
  return ring;
}

function circlePolygon(lng: number, lat: number, radiusM: number): GeoJsonGeometry {
  return {
    type: 'Polygon',
    coordinates: [circleRing(lng, lat, radiusM, 24, true)],
  };
}

function ringPolygon(lng: number, lat: number, innerM: number, outerM: number): GeoJsonGeometry {
  return {
    type: 'Polygon',
    coordinates: [
      circleRing(lng, lat, outerM, 24, true),
      circleRing(lng, lat, innerM, 24, false),
    ],
  };
}

function bufferPolygonBbox(geom: GeoJsonGeometry, bufferM: number): GeoJsonGeometry {
  const [minLng, minLat, maxLng, maxLat] = geometryBbox(geom);
  const midLat = (minLat + maxLat) / 2;
  const dLat = bufferM / 111320;
  const dLng = bufferM / (111320 * Math.max(0.1, Math.cos((midLat * Math.PI) / 180)));
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng - dLng, minLat - dLat],
        [maxLng + dLng, minLat - dLat],
        [maxLng + dLng, maxLat + dLat],
        [minLng - dLng, maxLat + dLat],
        [minLng - dLng, minLat - dLat],
      ],
    ],
  };
}

function roundNum(v: number | null | undefined, digits = 4): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const factor = Math.pow(10, digits);
  return Math.round(v * factor) / factor;
}

function computeRawStatistics(values: number[], totalObs: number, validPixelCount: number) {
  const n = values.length;
  if (n === 0) {
    return {
      mean: null,
      median: null,
      min: null,
      max: null,
      std_dev: null,
      observation_count: 0,
      missing_observation_count: totalObs,
      total_observation_count: totalObs,
      valid_pixel_count: validPixelCount,
    };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / n;
  return {
    mean: roundNum(mean, 4),
    median: roundNum(median, 4),
    min: roundNum(sorted[0], 4),
    max: roundNum(sorted[n - 1], 4),
    std_dev: roundNum(Math.sqrt(variance), 4),
    observation_count: n,
    missing_observation_count: Math.max(0, totalObs - n),
    total_observation_count: totalObs,
    valid_pixel_count: validPixelCount,
  };
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 15000): Promise<T> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} from Planetary Computer: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

async function searchSentinel2Items(
  geom: GeoJsonGeometry,
  startDate: string,
  endDate: string
): Promise<StacFeature[]> {
  const c = geometryCentroid(geom);
  // Quantize STAC catalog search point to ~110m (Sentinel-2 MGRS tiles span 100km x 100km)
  const qLng = Number(c.lng.toFixed(3));
  const qLat = Number(c.lat.toFixed(3));
  const searchPoint: GeoJsonGeometry = {
    type: 'Point',
    coordinates: [qLng, qLat],
  };

  const cacheKey = `stac:${qLng}:${qLat}:${geom.type === 'Polygon' || geom.type === 'MultiPolygon' ? JSON.stringify(geometryBbox(geom).map((v) => Number(v.toFixed(3)))) : 'pt'}:${startDate}:${endDate}`;

  return coalesceInflight<StacFeature[]>(cacheKey, async () => {
    const features: StacFeature[] = [];
    let nextBody: Record<string, unknown> | null = {
      collections: [S2_COLLECTION],
      intersects: geom.type === 'Polygon' || geom.type === 'MultiPolygon' ? geom : searchPoint,
      datetime: `${startDate}T00:00:00Z/${endDate}T23:59:59Z`,
      limit: 1000,
    };

    interface StacSearchResp {
      features?: StacFeature[];
      links?: Array<{ rel?: string; body?: Record<string, unknown>; method?: string }>;
    }

    let pages = 0;
    while (nextBody && pages < 3) {
      pages += 1;
      const data: StacSearchResp = await fetchJson<StacSearchResp>(
        `${PC_STAC_URL}/search`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextBody),
        },
        18000
      );

      if (Array.isArray(data.features)) {
        features.push(...data.features);
      }

      const nextLink = data.links?.find(
        (l: { rel?: string; body?: Record<string, unknown> }) => l.rel === 'next' && l.body
      );
      nextBody = nextLink?.body ?? null;
    }

    return features;
  });
}

function getBaselineOffset(feature: StacFeature): number {
  const raw = String(feature.properties?.['s2:processing_baseline'] || '0');
  const num = parseFloat(raw);
  return !Number.isNaN(num) && num >= 4.0 ? 1000 : 0;
}

function computeIndicesFromBands(
  b04Raw: number | null,
  b08Raw: number | null,
  b03Raw: number | null,
  b11Raw: number | null,
  b12Raw: number | null,
  offset: number
) {
  const norm = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.max(0, v - offset));
  const b04 = norm(b04Raw);
  const b08 = norm(b08Raw);
  const b03 = norm(b03Raw);
  const b11 = norm(b11Raw);
  const b12 = norm(b12Raw);

  const ratio = (a: number | null, b: number | null): number | null => {
    if (a === null || b === null) return null;
    const denom = a + b;
    if (denom === 0) return null;
    const val = (a - b) / denom;
    if (!Number.isFinite(val) || val < -1 || val > 1) return null;
    return roundNum(val, 4);
  };

  return {
    NDVI: ratio(b08, b04),
    NDWI: ratio(b03, b08),
    NSMI: ratio(b11, b12),
  };
}

function getItemDate(f: StacFeature): string {
  const dt = String(f.properties?.datetime || '');
  return dt.slice(0, 10);
}

function getItemCloud(f: StacFeature): number {
  const c = Number(f.properties?.['eo:cloud_cover']);
  return Number.isFinite(c) ? c : 100;
}

function deduplicateByDate(items: StacFeature[]): StacFeature[] {
  const byDate = new Map<string, StacFeature>();
  for (const item of items) {
    const date = getItemDate(item);
    if (!date) continue;
    const existing = byDate.get(date);
    if (!existing || getItemCloud(item) < getItemCloud(existing)) {
      byDate.set(date, item);
    }
  }
  return Array.from(byDate.values()).sort((a, b) => getItemDate(a).localeCompare(getItemDate(b)));
}

function downsampleEvenly<T>(items: T[], maxCount: number): T[] {
  if (items.length <= maxCount) return items;
  const out: T[] = [];
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.floor((i * (items.length - 1)) / (maxCount - 1));
    out.push(items[idx]);
  }
  return out;
}

async function samplePointScene(item: StacFeature, lng: number, lat: number) {
  const cacheKey = `pt:${item.id}:${lng.toFixed(5)}:${lat.toFixed(5)}`;
  return coalesceInflight(cacheKey, async () => {
    const url = `${PC_DATA_URL}/item/point/${lng},${lat}?collection=${S2_COLLECTION}&item=${encodeURIComponent(
      item.id
    )}&assets=B04&assets=B08&assets=B03&assets=B11&assets=B12&assets=SCL`;

    const resp = await fetchJson<{ values?: Array<number | null> }>(url, undefined, 12000);
    const vals = resp.values || [];
    const [b04 = null, b08 = null, b03 = null, b11 = null, b12 = null, sclRaw = null] = vals;
    const scl = sclRaw !== null && Number.isFinite(sclRaw) ? Math.round(sclRaw) : null;
    const clearScl = scl === 4 || scl === 5 || scl === 6;

    if (!clearScl) {
      return { NDVI: null, NDWI: null, NSMI: null, scl, valid: false };
    }

    const indices = computeIndicesFromBands(b04, b08, b03, b11, b12, getBaselineOffset(item));
    const valid = indices.NDVI !== null || indices.NDWI !== null || indices.NSMI !== null;
    return { ...indices, scl, valid };
  });
}

interface StatEntry {
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  count?: number;
  valid_pixels?: number;
  histogram?: [number[], number[]];
}

async function samplePolygonScene(item: StacFeature, geom: GeoJsonGeometry) {
  const cacheKey = `poly:${item.id}:${JSON.stringify(geom)}`;
  const cached = getCached<{
    NDVI: number | null;
    NDWI: number | null;
    NSMI: number | null;
    px10: number;
    px20: number;
    valid: boolean;
    waterPct: number | null;
  }>(cacheKey);
  if (cached) return cached;

  const featureBody = JSON.stringify({
    type: 'Feature',
    properties: {},
    geometry: geom,
  });

  const [bandRes, sclRes] = await Promise.all([
    fetchJson<{ properties?: { statistics?: Record<string, StatEntry> } }>(
      `${PC_DATA_URL}/item/statistics?collection=${S2_COLLECTION}&item=${encodeURIComponent(
        item.id
      )}&assets=B04&assets=B08&assets=B03&assets=B11&assets=B12`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: featureBody,
      },
      15000
    ),
    fetchJson<{ properties?: { statistics?: Record<string, StatEntry> } }>(
      `${PC_DATA_URL}/item/statistics?collection=${S2_COLLECTION}&item=${encodeURIComponent(
        item.id
      )}&assets=SCL&categorical=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: featureBody,
      },
      15000
    ),
  ]);

  const sclStat = sclRes.properties?.statistics?.SCL_b1;
  let clearCount = 0;
  let waterCount = 0;
  let totalSclCount = 0;

  if (sclStat?.histogram && Array.isArray(sclStat.histogram[0]) && Array.isArray(sclStat.histogram[1])) {
    const counts = sclStat.histogram[0];
    const classes = sclStat.histogram[1];
    for (let i = 0; i < classes.length; i++) {
      const cls = Math.round(classes[i]);
      const cnt = Number(counts[i] || 0);
      totalSclCount += cnt;
      if (cls === 4 || cls === 5 || cls === 6) clearCount += cnt;
      if (cls === 6) waterCount += cnt;
    }
  } else if (sclStat && typeof sclStat.min === 'number' && typeof sclStat.max === 'number') {
    const c = Number(sclStat.count || 0);
    totalSclCount = c;
    if (sclStat.min >= 4 && sclStat.max <= 6) {
      clearCount = c;
      if (sclStat.min === 6 && sclStat.max === 6) waterCount = c;
    }
  }

  const clearFrac = totalSclCount > 0 ? clearCount / totalSclCount : 0;
  if (clearCount === 0 || clearFrac < 0.35) {
    const out = {
      NDVI: null,
      NDWI: null,
      NSMI: null,
      px10: 0,
      px20: 0,
      valid: false,
      waterPct: null,
    };
    setCached(cacheKey, out);
    return out;
  }

  const stats = bandRes.properties?.statistics || {};
  const b04 = stats.B04_b1?.mean ?? null;
  const b08 = stats.B08_b1?.mean ?? null;
  const b03 = stats.B03_b1?.mean ?? null;
  const b11 = stats.B11_b1?.mean ?? null;
  const b12 = stats.B12_b1?.mean ?? null;
  const px10 = Math.round(stats.B08_b1?.count ?? clearCount);
  const px20 = Math.round(stats.B11_b1?.count ?? clearCount);

  const indices = computeIndicesFromBands(b04, b08, b03, b11, b12, getBaselineOffset(item));
  const waterPct =
    totalSclCount > 0
      ? roundNum(((waterCount > 0 ? waterCount : (indices.NDWI ?? -1) > 0 ? clearCount : 0) / totalSclCount) * 100, 2)
      : null;

  const out = {
    ...indices,
    px10,
    px20,
    valid: indices.NDVI !== null || indices.NDWI !== null || indices.NSMI !== null,
    waterPct,
  };
  setCached(cacheKey, out);
  return out;
}

export async function handleHealth(_req: express.Request, res: express.Response) {
  try {
    await fetchJson(`${PC_STAC_URL}/collections/${S2_COLLECTION}`, undefined, 8000);
    res.json({
      status: 'ok',
      earth_engine: 'connected',
      provider: 'planetary-computer-sentinel-2-l2a',
      collection: 'COPERNICUS/S2_SR_HARMONIZED (Sentinel-2 L2A STAC)',
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Satellite service unreachable';
    res.status(503).json({
      status: 'error',
      earth_engine: 'unavailable',
      error: msg,
    });
  }
}

export async function handleTimeseries(req: express.Request, res: express.Response) {
  try {
    const data = req.body || {};
    const point = data.point as { lat?: number; lng?: number } | undefined;
    const rawGeom = data.geometry;
    const startDate = String(data.start_date || '2020-01-01');
    const endDate = String(data.end_date || new Date().toISOString().slice(0, 10));
    const maxCloud = Math.max(0, Math.min(100, Number(data.max_cloud ?? 30)));
    const indexType = String(data.index_type || 'NDVI').toUpperCase();

    if (!validateDateRange(startDate, endDate)) {
      res.status(400).json({ success: false, error: 'Invalid start_date / end_date range' });
      return;
    }

    let analysisMode: 'point' | 'polygon' = 'point';
    let normGeom: GeoJsonGeometry | null = null;
    let centroid = { lat: 0, lng: 0 };

    if (rawGeom) {
      normGeom = normalizeGeometry(rawGeom);
      if (!normGeom) {
        res.status(400).json({ success: false, error: 'Invalid GeoJSON geometry' });
        return;
      }
      analysisMode = normGeom.type === 'Polygon' || normGeom.type === 'MultiPolygon' ? 'polygon' : 'point';
      centroid = geometryCentroid(normGeom);
    } else if (point && point.lat != null && point.lng != null) {
      const lat = Number(point.lat);
      const lng = Number(point.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ success: false, error: 'Invalid point coordinates' });
        return;
      }
      centroid = { lat, lng };
      normGeom = { type: 'Point', coordinates: [lng, lat] };
      analysisMode = 'point';
    } else {
      res.status(400).json({ success: false, error: 'Missing point coordinates or GeoJSON geometry' });
      return;
    }

    const respKey =
      analysisMode === 'polygon'
        ? `ts_resp:poly:${JSON.stringify(normGeom)}:${startDate}:${endDate}:${maxCloud}:${indexType}`
        : `ts_resp:pt:${centroid.lng.toFixed(5)}:${centroid.lat.toFixed(5)}:${startDate}:${endDate}:${maxCloud}:${indexType}`;

    const payload = await coalesceInflight(respKey, async () => {
      const rawItems = await searchSentinel2Items(normGeom!, startDate, endDate);
      const uniqueDateItems = deduplicateByDate(rawItems);

      const passingItems = uniqueDateItems.filter((item) => getItemCloud(item) <= maxCloud);
      const maxSamples = analysisMode === 'polygon' ? 36 : 52;
      const sampledPassingIds = new Set(downsampleEvenly(passingItems, maxSamples).map((i) => i.id));

      const itemsToSample = passingItems.filter((i) => sampledPassingIds.has(i.id));
      const sampledMap = new Map<
        string,
        { NDVI: number | null; NDWI: number | null; NSMI: number | null; valid: boolean; px10: number; px20: number }
      >();

      const concurrency = analysisMode === 'polygon' ? 16 : 24;
      await mapWithConcurrency(itemsToSample, concurrency, async (item) => {
        try {
          if (analysisMode === 'polygon' && normGeom) {
            const polyStats = await samplePolygonScene(item, normGeom);
            sampledMap.set(item.id, {
              NDVI: polyStats.NDVI,
              NDWI: polyStats.NDWI,
              NSMI: polyStats.NSMI,
              valid: polyStats.valid,
              px10: polyStats.px10,
              px20: polyStats.px20,
            });
          } else {
            const ptStats = await samplePointScene(item, centroid.lng, centroid.lat);
            sampledMap.set(item.id, {
              NDVI: ptStats.NDVI,
              NDWI: ptStats.NDWI,
              NSMI: ptStats.NSMI,
              valid: ptStats.valid,
              px10: ptStats.valid ? 1 : 0,
              px20: ptStats.valid ? 1 : 0,
            });
          }
        } catch {
          sampledMap.set(item.id, {
            NDVI: null,
            NDWI: null,
            NSMI: null,
            valid: false,
            px10: 0,
            px20: 0,
          });
        }
      });

      const series = uniqueDateItems
        .filter((item) => getItemCloud(item) > maxCloud || sampledPassingIds.has(item.id))
        .map((item) => {
          const dateStr = getItemDate(item);
          const cloudPct = roundNum(getItemCloud(item), 2);
          const passesCloud = getItemCloud(item) <= maxCloud;

          if (!passesCloud) {
            return {
              date: dateStr,
              scene_id: item.id,
              NDVI: null,
              NDWI: null,
              NSMI: null,
              valid: false,
              masked: true,
              cloud_pct: cloudPct,
              valid_pixel_count: 0,
              valid_pixel_count_10m: 0,
              valid_pixel_count_20m: 0,
              mask_reason: `Excluded: CLOUDY_PIXEL_PERCENTAGE (${cloudPct}%) > ${maxCloud}%`,
            };
          }

          const measured = sampledMap.get(item.id);
          const isValid = Boolean(measured?.valid);
          const px10 = measured?.px10 ?? 0;
          const px20 = measured?.px20 ?? 0;

          return {
            date: dateStr,
            scene_id: item.id,
            NDVI: isValid ? measured!.NDVI : null,
            NDWI: isValid ? measured!.NDWI : null,
            NSMI: isValid ? measured!.NSMI : null,
            valid: isValid,
            masked: !isValid,
            cloud_pct: cloudPct,
            valid_pixel_count: indexType !== 'NSMI' ? px10 : px20,
            valid_pixel_count_10m: px10,
            valid_pixel_count_20m: px20,
            mask_reason: isValid ? null : 'Masked: 0 valid clear SCL (4,5,6) pixels in AOI',
          };
        });

      const ndviVals = series.map((r) => r.NDVI).filter((v): v is number => v !== null);
      const ndwiVals = series.map((r) => r.NDWI).filter((v): v is number => v !== null);
      const nsmiVals = series.map((r) => r.NSMI).filter((v): v is number => v !== null);

      const totalObs = series.length;
      const sumPx10 = series.reduce((s, r) => s + (r.valid ? r.valid_pixel_count_10m : 0), 0);
      const sumPx20 = series.reduce((s, r) => s + (r.valid ? r.valid_pixel_count_20m : 0), 0);

      const ndviStats = computeRawStatistics(ndviVals, totalObs, sumPx10);
      const ndwiStats = computeRawStatistics(ndwiVals, totalObs, sumPx10);
      const nsmiStats = computeRawStatistics(nsmiVals, totalObs, sumPx20);

      const primaryStats =
        indexType === 'NDWI' ? ndwiStats : indexType === 'NSMI' ? nsmiStats : ndviStats;

      return {
        success: true,
        mode: analysisMode,
        data: series,
        count: totalObs,
        valid_count: primaryStats.observation_count,
        masked_count: primaryStats.missing_observation_count,
        empty_period: primaryStats.observation_count === 0,
        point: point || null,
        geometry: normGeom,
        max_cloud: maxCloud,
        stats: primaryStats,
        ndvi_stats: ndviStats,
        ndwi_stats: ndwiStats,
        nsmi_stats: nsmiStats,
        pipeline: {
          collection: 'COPERNICUS/S2_SR_HARMONIZED (Sentinel-2 L2A)',
          cloud_masking: ['eo:cloud_cover', 'SCL (retain 4, 5, 6)'],
          resolutions_m: { NDVI: 10, NDWI: 10, NSMI: 20 },
          raw_values_preserved: true,
          smoothing: 'none (raw Sentinel-2 acquisition observations preserved)',
          exclusive_end_date_handled: true,
        },
      };
    });

    res.json(payload);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Satellite time series query failed';
    res.status(502).json({ success: false, error: msg });
  }
}

export async function handleComposite(req: express.Request, res: express.Response) {
  try {
    const data = req.body || {};
    const normGeom = normalizeGeometry(data.geometry);
    const startDate = String(data.start_date || '2020-01-01');
    const endDate = String(data.end_date || new Date().toISOString().slice(0, 10));
    const maxCloud = Math.max(0, Math.min(100, Number(data.max_cloud ?? 30)));
    const indexType = String(data.index_type || 'NDVI').toUpperCase();

    if (!normGeom) {
      res.status(400).json({ success: false, error: 'Missing or invalid GeoJSON geometry' });
      return;
    }
    if (!validateDateRange(startDate, endDate)) {
      res.status(400).json({ success: false, error: 'Invalid start_date / end_date range' });
      return;
    }
    const meta = INDEX_METADATA[indexType];
    if (!meta) {
      res.status(400).json({ success: false, error: `Unsupported index_type: ${indexType}` });
      return;
    }

    const nativeScale = meta.native_resolution_m;
    const requestedScale = Number(data.scale || nativeScale);
    const statsScale = indexType === 'NSMI' ? Math.max(nativeScale, requestedScale) : requestedScale;

    const compKey = `comp_resp:${JSON.stringify(normGeom)}:${startDate}:${endDate}:${maxCloud}:${indexType}:${statsScale}`;
    const payload = await coalesceInflight(compKey, async () => {
      const polyGeom =
        normGeom.type === 'Polygon' || normGeom.type === 'MultiPolygon'
          ? normGeom
          : bufferPolygonBbox(normGeom, 500);

      const mosaicPayload = {
        collections: [S2_COLLECTION],
        intersects: polyGeom,
        datetime: `${startDate}T00:00:00Z/${endDate}T23:59:59Z`,
        'filter-lang': 'cql2-json',
        filter: {
          op: '<=',
          args: [{ property: 'eo:cloud_cover' }, maxCloud],
        },
      };

      // Run STAC search and mosaic registration in parallel to eliminate one round-trip
      const [rawItems, mosaicRes] = await Promise.all([
        searchSentinel2Items(normGeom, startDate, endDate),
        fetchJson<{ id: string }>(
          `${PC_DATA_URL}/mosaic/register`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mosaicPayload),
          },
          15000
        ),
      ]);

      const uniqueItems = deduplicateByDate(rawItems);
      const totalSceneCount = uniqueItems.length;
      const passing = uniqueItems.filter((i) => getItemCloud(i) <= maxCloud);

      if (passing.length === 0) {
        return {
          success: true,
          index_type: indexType,
          empty_period: true,
          image_count: 0,
          total_scene_count: totalSceneCount,
          tile_url: null,
          vis_params: null,
          date_range: `${startDate} to ${endDate}`,
          max_cloud: maxCloud,
          scale: statsScale,
          native_resolution_m: nativeScale,
          download_url: null,
          stats: computeRawStatistics([], totalSceneCount, 0),
        };
      }

      const sortedByCleanest = [...passing].sort((a, b) => {
        const diff = getItemCloud(a) - getItemCloud(b);
        return diff !== 0 ? diff : getItemDate(b).localeCompare(getItemDate(a));
      });
      const bestItem = sortedByCleanest[0];

      const exprMap: Record<string, string> = {
        NDVI: '(B08-B04)/(B08+B04)',
        NDWI: '(B03-B08)/(B03+B08)',
        NSMI: '(B11-B12)/(B11+B12)',
        TRUE_COLOR: 'B04',
      };

      const statsRes = await fetchJson<{ properties?: { statistics?: Record<string, StatEntry> } }>(
        `${PC_DATA_URL}/item/statistics?collection=${S2_COLLECTION}&item=${encodeURIComponent(
          bestItem.id
        )}&${
          indexType === 'TRUE_COLOR'
            ? 'assets=B04'
            : `expression=${encodeURIComponent(exprMap[indexType])}&asset_as_band=true`
        }`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'Feature', properties: {}, geometry: polyGeom }),
        },
        15000
      );

      const statValues = Object.values(statsRes.properties?.statistics || {})[0] || {};
      const pxCount = Math.round(statValues.count || 0);

      const tileParams = new URLSearchParams({ collection: S2_COLLECTION });
      if (indexType === 'NDVI') {
        tileParams.set('expression', '(B08-B04)/(B08+B04)');
        tileParams.set('asset_as_band', 'true');
        tileParams.set('rescale', '-0.2,0.9');
        tileParams.set('colormap_name', 'rdylgn');
      } else if (indexType === 'NDWI') {
        tileParams.set('expression', '(B03-B08)/(B03+B08)');
        tileParams.set('asset_as_band', 'true');
        tileParams.set('rescale', '-0.5,0.6');
        tileParams.set('colormap_name', 'ylgnbu');
      } else if (indexType === 'NSMI') {
        tileParams.set('expression', '(B11-B12)/(B11+B12)');
        tileParams.set('asset_as_band', 'true');
        tileParams.set('rescale', '-0.2,0.85');
        tileParams.set('colormap_name', 'viridis');
      } else {
        tileParams.set('assets', 'visual');
      }

      const tileUrl = `${PC_DATA_URL}/mosaic/${mosaicRes.id}/tiles/WebMercatorQuad/{z}/{x}/{y}?${tileParams.toString()}`;

      const dlParams = new URLSearchParams({
        index: indexType,
        start_date: startDate,
        end_date: endDate,
        max_cloud: String(maxCloud),
        scale: String(statsScale),
        geometry: JSON.stringify(normGeom),
      });

      return {
        success: true,
        index_type: indexType,
        empty_period: false,
        image_count: passing.length,
        total_scene_count: totalSceneCount,
        tile_url: tileUrl,
        vis_params: meta.vis_params,
        date_range: `${startDate} to ${endDate}`,
        max_cloud: maxCloud,
        scale: statsScale,
        native_resolution_m: nativeScale,
        download_url: `/api/download/geotiff?${dlParams.toString()}`,
        stats: {
          mean: roundNum(statValues.mean, 4),
          median: roundNum(statValues.median, 4),
          min: roundNum(statValues.min, 4),
          max: roundNum(statValues.max, 4),
          valid_pixel_count: pxCount,
          observation_count: passing.length,
          missing_observation_count: Math.max(0, totalSceneCount - passing.length),
          total_observation_count: totalSceneCount,
        },
        pipeline: {
          collection: 'COPERNICUS/S2_SR_HARMONIZED (Sentinel-2 L2A)',
          cloud_masking: ['eo:cloud_cover', 'SCL (retain 4, 5, 6)'],
          formula: meta.formula,
          native_resolution_m: nativeScale,
          reducer: 'median/best-scene mosaic',
          exclusive_end_date_handled: true,
        },
      };
    });

    res.json(payload);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Composite generation failed';
    res.status(502).json({ success: false, error: msg });
  }
}

export async function handleDownloadGeoTiff(req: express.Request, res: express.Response) {
  try {
    const body = req.body || {};
    const indexType = String(req.query.index || body.index_type || 'NDVI').toUpperCase();
    const startDate = String(req.query.start_date || body.start_date || '2020-01-01');
    const endDate = String(req.query.end_date || body.end_date || '2020-12-31');
    const maxCloud = Math.max(0, Math.min(100, Number(req.query.max_cloud || body.max_cloud || 30)));

    if (!validateDateRange(startDate, endDate)) {
      res.status(400).json({ success: false, error: 'Invalid date range' });
      return;
    }
    if (!INDEX_METADATA[indexType]) {
      res.status(400).json({ success: false, error: `Unsupported index_type: ${indexType}` });
      return;
    }

    let normGeom = normalizeGeometry(req.query.geometry || body.geometry);
    if (!normGeom) {
      const { min_lng, min_lat, max_lng, max_lat } = req.query;
      if (min_lng != null && min_lat != null && max_lng != null && max_lat != null) {
        normGeom = {
          type: 'Polygon',
          coordinates: [
            [
              [Number(min_lng), Number(min_lat)],
              [Number(min_lng), Number(max_lat)],
              [Number(max_lng), Number(max_lat)],
              [Number(max_lng), Number(min_lat)],
              [Number(min_lng), Number(min_lat)],
            ],
          ],
        };
      }
    }

    if (!normGeom) {
      res.status(400).json({ success: false, error: 'Missing AOI geometry or bounding box' });
      return;
    }

    const rawItems = await searchSentinel2Items(normGeom, startDate, endDate);
    const passing = rawItems.filter((i) => getItemCloud(i) <= maxCloud);
    if (passing.length === 0) {
      res.status(404).json({
        success: false,
        error: `No Sentinel-2 scenes found between ${startDate} and ${endDate} at <= ${maxCloud}% cloud cover.`,
      });
      return;
    }

    const bestItem = [...passing].sort((a, b) => getItemCloud(a) - getItemCloud(b))[0];
    const [minLng, minLat, maxLng, maxLat] = geometryBbox(normGeom);

    const params = new URLSearchParams({
      collection: S2_COLLECTION,
      item: bestItem.id,
      max_size: '1024',
    });

    if (indexType === 'NDVI') {
      params.set('expression', '(B08-B04)/(B08+B04)');
      params.set('asset_as_band', 'true');
    } else if (indexType === 'NDWI') {
      params.set('expression', '(B03-B08)/(B03+B08)');
      params.set('asset_as_band', 'true');
    } else if (indexType === 'NSMI') {
      params.set('expression', '(B11-B12)/(B11+B12)');
      params.set('asset_as_band', 'true');
    } else {
      params.append('assets', 'B04');
      params.append('assets', 'B03');
      params.append('assets', 'B02');
    }

    const tifUrl = `${PC_DATA_URL}/item/bbox/${minLng},${minLat},${maxLng},${maxLat}.tif?${params.toString()}`;
    const upstream = await fetch(tifUrl, { signal: AbortSignal.timeout(45000) });
    if (!upstream.ok) {
      const errTxt = await upstream.text().catch(() => '');
      res.status(502).json({
        success: false,
        error: `GeoTIFF export failed (${upstream.status}): ${errTxt.slice(0, 200)}`,
      });
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    const filename = `${indexType}_${startDate}_to_${endDate}.tif`;
    res.status(200);
    res.setHeader('Content-Type', 'image/tiff');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'GeoTIFF export failed';
    res.status(500).json({ success: false, error: msg });
  }
}

async function summarizeZone(
  zoneGeom: GeoJsonGeometry,
  startDate: string,
  endDate: string,
  maxCloud: number,
  precomputedItems?: StacFeature[]
) {
  const rawItems = precomputedItems ?? (await searchSentinel2Items(zoneGeom, startDate, endDate));
  const uniquePassing = deduplicateByDate(rawItems).filter((i) => getItemCloud(i) <= maxCloud);
  if (uniquePassing.length === 0) {
    return {
      observation_count: 0,
      NDVI: null,
      NDWI: null,
      NSMI: null,
      water_persistence_pct: null,
    };
  }

  const sampled = downsampleEvenly(uniquePassing, 10);
  const results = await mapWithConcurrency(sampled, 10, async (item) => {
    try {
      return await samplePolygonScene(item, zoneGeom);
    } catch {
      return null;
    }
  });

  const valid = results.filter((r): r is NonNullable<typeof r> => Boolean(r && r.valid));
  if (valid.length === 0) {
    return {
      observation_count: 0,
      NDVI: null,
      NDWI: null,
      NSMI: null,
      water_persistence_pct: null,
    };
  }

  const medianOf = (vals: Array<number | null>) => {
    const clean = vals.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
    if (clean.length === 0) return null;
    const mid = Math.floor(clean.length / 2);
    return roundNum(clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2, 4);
  };

  const waterPcts = valid
    .map((r) => r.waterPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgWaterPct =
    waterPcts.length > 0
      ? roundNum(waterPcts.reduce((s, v) => s + v, 0) / waterPcts.length, 2)
      : null;

  return {
    observation_count: uniquePassing.length,
    NDVI: medianOf(valid.map((v) => v.NDVI)),
    NDWI: medianOf(valid.map((v) => v.NDWI)),
    NSMI: medianOf(valid.map((v) => v.NSMI)),
    water_persistence_pct: avgWaterPct,
  };
}

async function fetchWorldCoverClasses(outerGeom: GeoJsonGeometry) {
  const wcKey = `wc:${JSON.stringify(geometryBbox(outerGeom).map((v) => Number(v.toFixed(4))))}`;
  try {
    return await coalesceInflight(wcKey, async () => {
      const stac = await fetchJson<{ features?: StacFeature[] }>(
        `${PC_STAC_URL}/search`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            collections: [WORLDCOVER_COLLECTION],
            intersects: outerGeom,
            limit: 1,
          }),
        },
        12000
      );
      const wcItem = stac.features?.[0];
      if (!wcItem) return { dataset: 'ESA/WorldCover/v200', classes: {} };

      const statsResp = await fetchJson<{ properties?: { statistics?: Record<string, StatEntry> } }>(
        `${PC_DATA_URL}/item/statistics?collection=${WORLDCOVER_COLLECTION}&item=${encodeURIComponent(
          wcItem.id
        )}&assets=map&categorical=true`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'Feature', properties: {}, geometry: outerGeom }),
        },
        15000
      );

      const mapStat = statsResp.properties?.statistics?.map_b1;
      const counts = mapStat?.histogram?.[0] || [];
      const codes = mapStat?.histogram?.[1] || [];
      const total = counts.reduce((s, c) => s + Number(c || 0), 0) || 1;

      const entries: Array<[string, number]> = [];
      for (let i = 0; i < codes.length; i++) {
        const code = Math.round(codes[i]);
        const cnt = Number(counts[i] || 0);
        if (cnt <= 0) continue;
        const label = WORLDCOVER_LABELS[code] || `Class ${code}`;
        const pct = roundNum((cnt / total) * 100, 2) ?? 0;
        entries.push([label, pct]);
      }
      entries.sort((a, b) => b[1] - a[1]);

      const classes: Record<string, number> = {};
      for (const [label, pct] of entries) {
        classes[label] = pct;
      }

      return {
        dataset: 'ESA/WorldCover/v200',
        classes,
      };
    });
  } catch {
    return { dataset: 'ESA/WorldCover/v200', classes: {} };
  }
}

export async function handlePondAnalyze(req: express.Request, res: express.Response) {
  try {
    const data = req.body || {};
    const pondGeometry = normalizeGeometry(data.pond_geometry || data.geometry);
    const point = data.point as { lat?: number; lng?: number } | undefined;
    const pondRadiusM = Math.max(15, Math.min(500, Number(data.pond_radius_m ?? 35)));
    const bufferM = Math.max(50, Math.min(2000, Number(data.buffer_m ?? 200)));
    const startDate = String(data.start_date || '2020-01-01');
    const endDate = String(data.end_date || '2020-12-31');
    const maxCloud = Math.max(0, Math.min(100, Number(data.max_cloud ?? 30)));

    if (!validateDateRange(startDate, endDate)) {
      res.status(400).json({ success: false, error: 'Invalid start_date / end_date range' });
      return;
    }

    let pondGeom: GeoJsonGeometry;
    let surroundingRing: GeoJsonGeometry;
    let outerGeom: GeoJsonGeometry;

    if (pondGeometry && pondGeometry.type !== 'Point') {
      pondGeom = pondGeometry;
      outerGeom = bufferPolygonBbox(pondGeometry, bufferM);
      surroundingRing = outerGeom;
    } else {
      const coords =
        pondGeometry?.type === 'Point' && Array.isArray(pondGeometry.coordinates)
          ? { lng: Number(pondGeometry.coordinates[0]), lat: Number(pondGeometry.coordinates[1]) }
          : point && point.lat != null && point.lng != null
            ? { lng: Number(point.lng), lat: Number(point.lat) }
            : null;
      if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
        res.status(400).json({ success: false, error: 'Provide pond_geometry GeoJSON or pond GPS point' });
        return;
      }
      pondGeom = circlePolygon(coords.lng, coords.lat, pondRadiusM);
      outerGeom = circlePolygon(coords.lng, coords.lat, pondRadiusM + bufferM);
      surroundingRing = ringPolygon(coords.lng, coords.lat, pondRadiusM, pondRadiusM + bufferM);
    }

    const beforeRange = data.before_range as { start_date?: string; end_date?: string } | undefined;
    const afterRange = data.after_range as { start_date?: string; end_date?: string } | undefined;

    const pondCacheKey = `pond_resp:${JSON.stringify(pondGeom)}:${bufferM}:${startDate}:${endDate}:${maxCloud}:${beforeRange?.start_date || ''}:${afterRange?.start_date || ''}`;

    const payload = await coalesceInflight(pondCacheKey, async () => {
      // Fetch STAC items & WorldCover in parallel, then reuse STAC items for both inner pond and buffer ring
      const [sharedStacItems, landcover] = await Promise.all([
        searchSentinel2Items(outerGeom, startDate, endDate),
        fetchWorldCoverClasses(outerGeom),
      ]);

      const [pondSummary, surroundingSummary] = await Promise.all([
        summarizeZone(pondGeom, startDate, endDate, maxCloud, sharedStacItems),
        summarizeZone(surroundingRing, startDate, endDate, maxCloud, sharedStacItems),
      ]);

      let beforeAfter: Record<string, unknown> | null = null;
      if (
        beforeRange?.start_date &&
        beforeRange?.end_date &&
        afterRange?.start_date &&
        afterRange?.end_date &&
        validateDateRange(beforeRange.start_date, beforeRange.end_date) &&
        validateDateRange(afterRange.start_date, afterRange.end_date)
      ) {
        const [beforeZone, afterZone] = await Promise.all([
          summarizeZone(surroundingRing, beforeRange.start_date, beforeRange.end_date, maxCloud),
          summarizeZone(surroundingRing, afterRange.start_date, afterRange.end_date, maxCloud),
        ]);
        const ndviDelta =
          beforeZone.NDVI !== null && afterZone.NDVI !== null
            ? roundNum(afterZone.NDVI - beforeZone.NDVI, 4)
            : null;
        beforeAfter = {
          before: beforeZone,
          after: afterZone,
          observed_surrounding_ndvi_delta: ndviDelta,
          causation_note:
            'Observed satellite spectral difference only; establishing causal pond impact requires hydrologic controls, rainfall normalization, and field verification.',
        };
      }

      return {
        success: true,
        date_range: `${startDate} to ${endDate}`,
        max_cloud: maxCloud,
        pond_zone: pondSummary,
        surrounding_agriculture_zone: surroundingSummary,
        landcover_esa_worldcover: landcover,
        before_after_comparison: beforeAfter,
        data_source: 'COPERNICUS/S2_SR_HARMONIZED (Sentinel-2 L2A)',
      };
    });

    res.json(payload);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Pond analysis failed';
    res.status(502).json({ success: false, error: msg });
  }
}
