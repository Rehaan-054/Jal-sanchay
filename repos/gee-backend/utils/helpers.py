import datetime
import json
import math
import ee


def validate_date_range(start_date, end_date):
    try:
        s = datetime.datetime.strptime(start_date, "%Y-%m-%d")
        e = datetime.datetime.strptime(end_date, "%Y-%m-%d")
        return s <= e
    except (ValueError, TypeError):
        return False


def exclusive_end_date(end_date):
    """
    Earth Engine .filterDate(start, end) treats `end` as exclusive.
    Advance by +1 day so the user's selected final date is included.
    """
    e = datetime.datetime.strptime(end_date, "%Y-%m-%d")
    return (e + datetime.timedelta(days=1)).strftime("%Y-%m-%d")


def normalize_geojson_geometry(raw_geometry):
    """
    Normalizes FeatureCollection / Feature / Geometry dicts to a raw GeoJSON geometry object.
    """
    if isinstance(raw_geometry, str):
        raw_geometry = json.loads(raw_geometry)
    if not isinstance(raw_geometry, dict):
        raise ValueError("Invalid GeoJSON geometry payload.")

    g_type = raw_geometry.get("type")
    if g_type == "FeatureCollection":
        features = raw_geometry.get("features") or []
        if not features:
            raise ValueError("FeatureCollection contains no features.")
        return normalize_geojson_geometry(features[0])
    if g_type == "Feature":
        geom = raw_geometry.get("geometry")
        if not geom:
            raise ValueError("GeoJSON Feature has no geometry.")
        return normalize_geojson_geometry(geom)
    if g_type in ("Polygon", "MultiPolygon", "Point", "MultiPoint", "LineString", "MultiLineString"):
        return raw_geometry

    raise ValueError(f"Unsupported GeoJSON geometry type: {g_type}")


def geojson_to_ee_geometry(raw_geometry, point_buffer_m=10):
    """
    Converts GeoJSON to ee.Geometry while preserving exact polygon boundaries.
    Only buffers Point geometries by `point_buffer_m` (default 10m = 1 Sentinel-2 pixel).
    """
    norm = normalize_geojson_geometry(raw_geometry)
    geom = ee.Geometry(norm)
    if norm.get("type") == "Point" and point_buffer_m and point_buffer_m > 0:
        return geom.buffer(float(point_buffer_m))
    return geom


def estimate_bbox_span_meters(norm_geom):
    """
    Roughly estimates bounding-box width/height in meters so GeoTIFF getDownloadURL
    can enforce safe scale within Earth Engine's download byte limits.
    """
    g_type = norm_geom.get("type")
    coords = norm_geom.get("coordinates") or []
    pts = []
    if g_type == "Polygon" and coords:
        pts = coords[0]
    elif g_type == "MultiPolygon" and coords and coords[0]:
        pts = coords[0][0]
    elif g_type == "Point" and len(coords) >= 2:
        pts = [coords]
    if not pts:
        return 1000.0, 1000.0

    lngs = [float(p[0]) for p in pts if len(p) >= 2]
    lats = [float(p[1]) for p in pts if len(p) >= 2]
    if not lngs or not lats:
        return 1000.0, 1000.0

    mid_lat = (min(lats) + max(lats)) / 2.0
    lat_m = max(20.0, (max(lats) - min(lats)) * 111320.0)
    lng_m = max(20.0, (max(lngs) - min(lngs)) * 111320.0 * max(0.1, math.cos(math.radians(mid_lat))))
    return lng_m, lat_m


def compute_raw_statistics(values, total_observation_count=None, valid_pixel_count=None):
    """
    Computes scientific statistics strictly from non-null raw observations,
    preserving the complete physically valid range [-1, +1].
    """
    clean = [float(v) for v in values if v is not None and math.isfinite(float(v))]
    obs_count = len(clean)
    total_count = total_observation_count if total_observation_count is not None else obs_count
    missing_count = max(0, total_count - obs_count)
    px_count = valid_pixel_count if valid_pixel_count is not None else obs_count

    if obs_count == 0:
        return {
            "mean": None,
            "median": None,
            "min": None,
            "max": None,
            "valid_pixel_count": int(px_count),
            "observation_count": 0,
            "missing_observation_count": int(missing_count),
            "total_observation_count": int(total_count),
        }

    sorted_vals = sorted(clean)
    mid = obs_count // 2
    median = (
        sorted_vals[mid]
        if obs_count % 2 == 1
        else (sorted_vals[mid - 1] + sorted_vals[mid]) / 2.0
    )

    return {
        "mean": round(sum(clean) / obs_count, 4),
        "median": round(median, 4),
        "min": round(sorted_vals[0], 4),
        "max": round(sorted_vals[-1], 4),
        "valid_pixel_count": int(px_count),
        "observation_count": int(obs_count),
        "missing_observation_count": int(missing_count),
        "total_observation_count": int(total_count),
    }
