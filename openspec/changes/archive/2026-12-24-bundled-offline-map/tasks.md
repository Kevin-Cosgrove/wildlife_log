# Tasks

## 1. Bundled Regional Base Map Data

- [x] 1.1 Source and generate a simplified, public-domain Southwest Florida GeoJSON basemap (`frontend/src/features/map/data/swfl-basemap.json`) clipped with padding beyond `data/regions/swfl.json` bounds (`lat 24.9–28.2`, `lng -83.5–-80.2`) and coordinates rounded to 4 decimal places, including land/barrier-island polygons, major water/county outlines as available, and metadata recording the public-domain source; verify valid GeoJSON structure, non-empty features covering Pine Island/Sanibel/Fort Myers/Naples, and compact file size (`< 150 KB` raw)
- [x] 1.2 Add regional landmark labels and data provenance documentation in `frontend/src/features/map/data/README.md` (documenting source dataset and regeneration steps), and verify referenced files and bounds match `data/regions/swfl.json`

## 2. Offline Bundled Base Map Layer & Styling

- [x] 2.1 Update `frontend/src/features/map/mapConfig.ts` to remove `MAP_TILE_URL` and `MAP_TILE_ATTRIBUTION` third-party CARTO references, add Coastal Field-Dex basemap colors, zoom bounds (`minZoom: 7`, `maxZoom: 13`), public-domain data attribution, and the `REGION_BASEMAPS` registry mapping `'swfl'` to the bundled GeoJSON dataset and landmark labels; verify `npm run typecheck` passes in `frontend/`
- [x] 2.2 Create `frontend/src/features/map/BundledBaseMapLayer.tsx` rendering bundled GeoJSON land/coastline/water/boundary layers, a subtle lat/lng graticule, non-interactive landmark labels below marker z-index, and a self-contained fallback coastal grid + region bounding outline when a region has no bundled geometry; add unit tests covering both the `swfl` bundled layer and the missing-geometry fallback and verify `npm test` passes
- [x] 2.3 Update `frontend/src/features/map/SightingsMapPage.tsx` to replace `<TileLayer />` with `<BundledBaseMapLayer />` and constrain `<MapContainer>` with `minZoom`/`maxZoom` from config, and add Coastal Field-Dex ocean background and non-interactive label styles in `frontend/src/index.css`; verify `SightingsMapPage.test.tsx` is updated to assert zero `.leaflet-tile` / `basemaps.cartocdn.com` references, presence of bundled basemap geometry, and preservation of pin rendering, filtering, empty state, detail sheet, and species navigation, with `npm test` passing

## 3. Verification

- [x] 3.1 Run `npm run typecheck`, `npm test`, and `npm run build` in `frontend/` and verify zero errors, confirming no references to `basemaps.cartocdn.com` remain anywhere in `frontend/src/` or `frontend/dist/`
- [x] 3.2 Run `grep` or inspect built assets to confirm the bundled SWFL basemap is included inside Vite's build output (so Workbox precaches it automatically) and document the observed bundle size delta in the apply summary
