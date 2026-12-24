# Bundled Regional Base Map Data

This directory holds static, public-domain GeoJSON basemaps imported directly by the frontend so the Private Sightings Map renders completely offline with zero runtime requests to third-party map or tile servers, no API keys, no authentication, no payment, and no separate tile hosting.

## Files

- `swfl-basemap.json` — Southwest Florida regional basemap (`24` Florida counties, `1,405` simplified vertices, ~29.2 KB raw / ~8.1 KB gzipped).
  - **Source**: US Census Bureau 2025 Cartographic Boundary File — US Counties, 1:500,000 (`cb_2025_us_county_500k.zip`), public domain U.S. government work.
  - **Source URL**: `https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip`
  - **CRS**: `EPSG:4326` (NAD83/WGS84)
  - **Region Catalog Alignment**: Matches and pads beyond `data/regions/swfl.json` (`north: 27.65, south: 25.45, east: -80.85, west: -82.85`).
  - **Extract Bounding Box**: `lat 24.9–28.2`, `lng -83.5–-80.2` (prevents clipped edges when panning).
  - **Precision & Simplification**: Coordinates rounded to 4 decimal places (`~11 m`). Core SWFL counties (`Charlotte`, `Collier`, `DeSoto`, `Glades`, `Hendry`, `Lee`, `Sarasota`) use a tighter Douglas-Peucker tolerance (`0.0012°`) to preserve barrier islands (Sanibel, Captiva, Cayo Costa, Gasparilla, Pine Island) and Charlotte Harbor; surrounding Florida counties use `0.0040°` for compact context.
  - **Known Detail Trade-off**: County cartographic boundaries capture the Gulf coastline, Charlotte Harbor, Pine Island Sound, San Carlos Bay, and major barrier islands clearly, while small inland canals and streets are intentionally omitted. (Note: inland Census county polygons include water territory for Lake Okeechobee.)

## Landmark Labels

Non-interactive regional reference labels for `swfl` live in `frontend/src/features/map/mapConfig.ts` (`SWFL_LANDMARKS`) and render beneath sighting pins:

- Cities / towns: Fort Myers, Cape Coral, Punta Gorda, Naples
- Barrier islands & preserves: Pine Island, Sanibel Island, Captiva Island, Marco Island, Gasparilla Island
- Coastal waters: Charlotte Harbor, Pine Island Sound, Estero Bay, Gulf of Mexico

## Regenerating `swfl-basemap.json`

```bash
curl -fsSL https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip \
  -o /tmp/cb_2025_us_county_500k.zip
python3 scripts/generate_swfl_basemap.py /tmp/cb_2025_us_county_500k.zip
rm /tmp/cb_2025_us_county_500k.zip
```

Because `swfl-basemap.json` is imported via static ES module import from `src/features/map/mapConfig.ts`, Vite bundles it directly into the app JavaScript and Workbox precaches it automatically for offline PWA use with no changes to `vite.config.ts`.
