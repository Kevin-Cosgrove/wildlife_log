#!/usr/bin/env python3
"""Generate a compact, public-domain Southwest Florida GeoJSON basemap.

Source:
    US Census Bureau 2025 Cartographic Boundary File — US Counties (1:500,000)
    https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip
    (Public domain U.S. government geographic data; no API key or attribution restriction.)

Usage:
    curl -fsSL https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip \
        -o /tmp/cb_2025_us_county_500k.zip
    python3 scripts/generate_swfl_basemap.py /tmp/cb_2025_us_county_500k.zip
"""

from __future__ import annotations

import json
import math
import struct
import sys
import zipfile
from pathlib import Path
from typing import Iterable

# Padded well beyond data/regions/swfl.json bounds (north 27.65, south 25.45, east -80.85, west -82.85)
# so panning near the region edges never exposes abruptly clipped Florida land.
FILTER_BBOX = {
    "west": -83.5,
    "south": 24.9,
    "east": -80.2,
    "north": 28.2,
}

# Douglas-Peucker simplification tolerance in degrees (~0.002° ≈ 200 m).
# Keeps Sanibel, Captiva, Cayo Costa, Gasparilla, Pine Island, and Ten Thousand Islands crisp
# while keeping total GeoJSON well under 150 KB raw.
CORE_COUNTIES = {"Charlotte", "Collier", "Lee", "Glades", "Hendry", "Sarasota", "DeSoto"}
CORE_TOLERANCE_DEG = 0.0012
SURROUNDING_TOLERANCE_DEG = 0.0040
MIN_RING_AREA_SQ_DEG = 0.000015  # Drop tiny sub-pixel specks (< ~0.18 km²) outside core
COORD_DECIMALS = 4

DEFAULT_OUTPUT = Path("frontend/src/features/map/data/swfl-basemap.json")


def signed_area(ring: list[tuple[float, float]]) -> float:
    """Shoelace signed area (positive = counter-clockwise in lng/lat)."""
    total = 0.0
    n = len(ring)
    for i in range(n - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        total += x1 * y2 - x2 * y1
    return total * 0.5


def point_segment_distance(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
) -> float:
    px, py = p
    ax, ay = a
    bx, by = b
    dx = bx - ax
    dy = by - ay
    if dx == 0.0 and dy == 0.0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def simplify_dp(
    points: list[tuple[float, float]],
    tolerance: float,
) -> list[tuple[float, float]]:
    """Iterative Douglas-Peucker simplification."""
    if len(points) <= 3 or tolerance <= 0:
        return points

    keep = [False] * len(points)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(points) - 1)]

    while stack:
        start, end = stack.pop()
        if end <= start + 1:
            continue
        max_dist = -1.0
        max_idx = -1
        a = points[start]
        b = points[end]
        for i in range(start + 1, end):
            d = point_segment_distance(points[i], a, b)
            if d > max_dist:
                max_dist = d
                max_idx = i
        if max_dist > tolerance and max_idx != -1:
            keep[max_idx] = True
            stack.append((start, max_idx))
            stack.append((max_idx, end))

    return [pt for pt, flag in zip(points, keep) if flag]


def simplify_closed_ring(
    ring: list[tuple[float, float]],
    tolerance: float,
    min_abs_area: float,
) -> list[list[float]] | None:
    if len(ring) < 4:
        return None
    if ring[0] != ring[-1]:
        ring = ring + [ring[0]]

    # Split at the vertex farthest from ring[0] so closed-ring DP never collapses the ring.
    start = ring[0]
    far_idx = max(range(1, len(ring) - 1), key=lambda i: math.hypot(ring[i][0] - start[0], ring[i][1] - start[1]))
    first_half = simplify_dp(ring[: far_idx + 1], tolerance)
    second_half = simplify_dp(ring[far_idx:], tolerance)
    merged = first_half[:-1] + second_half

    if len(merged) < 4:
        return None

    # Deduplicate consecutive rounded coordinates
    rounded: list[tuple[float, float]] = []
    for x, y in merged:
        rx = round(x, COORD_DECIMALS)
        ry = round(y, COORD_DECIMALS)
        if not rounded or (rx, ry) != rounded[-1]:
            rounded.append((rx, ry))

    if rounded[0] != rounded[-1]:
        rounded.append(rounded[0])

    if len(rounded) < 4:
        return None

    area = abs(signed_area(rounded))
    if area < min_abs_area:
        return None

    return [[x, y] for x, y in rounded]


def bbox_intersects(
    xmin: float,
    ymin: float,
    xmax: float,
    ymax: float,
    bbox: dict[str, float],
) -> bool:
    return not (
        xmax < bbox["west"]
        or xmin > bbox["east"]
        or ymax < bbox["south"]
        or ymin > bbox["north"]
    )


def ring_intersects_bbox(ring: Iterable[tuple[float, float]], bbox: dict[str, float]) -> bool:
    xs = []
    ys = []
    for x, y in ring:
        xs.append(x)
        ys.append(y)
    if not xs:
        return False
    return bbox_intersects(min(xs), min(ys), max(xs), max(ys), bbox)


def parse_dbf(dbf_bytes: bytes) -> list[dict[str, str]]:
    nrec, hlen, rlen = struct.unpack("<IHH", dbf_bytes[4:12])
    fields: list[tuple[str, int]] = []
    off = 32
    while dbf_bytes[off] != 0x0D:
        name = dbf_bytes[off : off + 11].split(b"\x00", 1)[0].decode("ascii")
        flen = dbf_bytes[off + 16]
        fields.append((name, flen))
        off += 32

    records: list[dict[str, str]] = []
    for i in range(nrec):
        rec = dbf_bytes[hlen + i * rlen : hlen + (i + 1) * rlen]
        pos = 1
        row: dict[str, str] = {}
        for name, flen in fields:
            row[name] = rec[pos : pos + flen].decode("latin1").strip()
            pos += flen
        records.append(row)
    return records


def build_geojson(zip_path: Path) -> dict:
    with zipfile.ZipFile(zip_path) as zf:
        shp_name = next(n for n in zf.namelist() if n.endswith(".shp"))
        dbf_name = next(n for n in zf.namelist() if n.endswith(".dbf"))
        shp_bytes = zf.read(shp_name)
        dbf_bytes = zf.read(dbf_name)

    records = parse_dbf(dbf_bytes)
    features: list[dict] = []

    pos = 100
    idx = 0
    while pos < len(shp_bytes):
        _rnum, rlen_words = struct.unpack(">II", shp_bytes[pos : pos + 8])
        pos += 8
        end = pos + rlen_words * 2
        shape_type = struct.unpack("<I", shp_bytes[pos : pos + 4])[0]
        rec = records[idx]
        idx += 1

        if rec.get("STATEFP") == "12" and shape_type in (5, 15, 25):
            xmin, ymin, xmax, ymax = struct.unpack("<4d", shp_bytes[pos + 4 : pos + 36])
            if bbox_intersects(xmin, ymin, xmax, ymax, FILTER_BBOX):
                name = rec["NAME"]
                is_core = name in CORE_COUNTIES
                tolerance = CORE_TOLERANCE_DEG if is_core else SURROUNDING_TOLERANCE_DEG
                min_area = 0.0 if is_core else MIN_RING_AREA_SQ_DEG

                nparts, npts = struct.unpack("<II", shp_bytes[pos + 36 : pos + 44])
                parts = list(
                    struct.unpack(f"<{nparts}I", shp_bytes[pos + 44 : pos + 44 + 4 * nparts])
                ) + [npts]
                pt_off = pos + 44 + 4 * nparts
                pts = [
                    struct.unpack("<2d", shp_bytes[pt_off + 16 * i : pt_off + 16 * (i + 1)])
                    for i in range(npts)
                ]

                polygons: list[list[list[list[float]]]] = []
                # In ESRI Shapefiles, outer rings are clockwise (negative shoelace area)
                # and holes are counter-clockwise (positive shoelace area).
                # Convert to RFC 7946 GeoJSON: outer CCW, holes CW.
                for p in range(nparts):
                    raw_ring = pts[parts[p] : parts[p + 1]]
                    if not ring_intersects_bbox(raw_ring, FILTER_BBOX):
                        continue
                    is_hole = signed_area(raw_ring) > 0
                    simplified = simplify_closed_ring(raw_ring, tolerance, min_area)
                    if simplified is None:
                        continue
                    # Enforce RFC 7946 winding order
                    ring_area = signed_area([(x, y) for x, y in simplified])
                    if not is_hole and ring_area < 0:
                        simplified.reverse()
                    elif is_hole and ring_area > 0:
                        simplified.reverse()

                    if is_hole and polygons:
                        polygons[-1].append(simplified)
                    elif not is_hole:
                        polygons.append([simplified])

                if polygons:
                    geometry = (
                        {"type": "Polygon", "coordinates": polygons[0]}
                        if len(polygons) == 1
                        else {"type": "MultiPolygon", "coordinates": polygons}
                    )
                    features.append(
                        {
                            "type": "Feature",
                            "properties": {
                                "name": name,
                                "kind": "land",
                                "core": is_core,
                            },
                            "geometry": geometry,
                        }
                    )

        pos = end

    features.sort(key=lambda f: f["properties"]["name"])

    return {
        "type": "FeatureCollection",
        "metadata": {
            "region_id": "swfl",
            "source": "US Census Bureau 2025 Cartographic Boundary File (cb_2025_us_county_500k)",
            "license": "Public domain (U.S. Government work)",
            "crs": "EPSG:4326 (NAD83/WGS84)",
            "bbox": FILTER_BBOX,
            "precision_decimals": COORD_DECIMALS,
        },
        "features": features,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print(f"Usage: {sys.argv[0]} <cb_2025_us_county_500k.zip> [output.json]", file=sys.stderr)
        return 1

    zip_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2]) if len(sys.argv) >= 3 else DEFAULT_OUTPUT
    out_path.parent.mkdir(parents=True, exist_ok=True)

    geojson = build_geojson(zip_path)
    raw = json.dumps(geojson, separators=(",", ":"))
    out_path.write_text(raw, encoding="utf-8")

    vertex_count = 0
    for f in geojson["features"]:
        geom = f["geometry"]
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        for poly in polys:
            for ring in poly:
                vertex_count += len(ring)

    print(f"Wrote {out_path} ({len(raw):,} bytes, {len(geojson['features'])} counties, {vertex_count:,} vertices)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
