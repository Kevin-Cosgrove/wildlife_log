# Design

## Context

See `proposal.md` for motivation and scope, and `specs/sightings-map/spec.md` for the modified behavioral contract.

Currently, [SightingsMapPage.tsx](file:///home/developer/wildlife_log/frontend/src/features/map/SightingsMapPage.tsx) mounts a Leaflet `<MapContainer>` with a `<TileLayer>` pointing at `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png` (defined in [mapConfig.ts](file:///home/developer/wildlife_log/frontend/src/features/map/mapConfig.ts)). Leaflet (`leaflet`, `react-leaflet`, `leaflet.markercluster`), `ClusteredSightingsLayer`, `MapFilterBar`, and `SelectedSightingSheet` already work well and stay intact.

The Southwest Florida catalog in [swfl.json](file:///home/developer/wildlife_log/data/regions/swfl.json) defines:
- Center: `26.5629, -81.9495` (default zoom `9`)
- Bounds: `north: 27.65, south: 25.45, east: -80.85, west: -82.85`

Note also that [vite.config.ts](file:///home/developer/wildlife_log/frontend/vite.config.ts) precaches `**/*.{js,css,html,svg,png,ico,woff2}` via Workbox with `runtimeCaching: []`.

## Goals / Non-Goals

**Goals:**
- Zero runtime network requests to any third-party map or tile server.
- Zero API keys, accounts, authentication, payment, or separate tile hosting.
- Offline-ready regional basemap automatically bundled and precached with the PWA.
- High-contrast, daylight-readable Coastal Field-Dex land/water/coastline styling matching the rest of the app palette.
- Zero new runtime npm dependencies where practical.

**Non-Goals:**
- Street-, road-, or individual dock/canal-level zoom imagery.
- Self-hosted PMTiles or raster tile pipelines in S3/CloudFront.
- Dynamic downloading of map geometry at runtime.
- Changing backend APIs, DynamoDB schemas, or sighting coordinate privacy rules.

## Decisions

### 1. Keep Leaflet + Replace `<TileLayer />` with Bundled GeoJSON Layers
- **Decision**: Retain `leaflet`, `react-leaflet`, and `leaflet.markercluster`, remove `<TileLayer />`, and introduce a `<BundledBaseMapLayer />` component that renders static GeoJSON polygons (land/islands, optional inland lakes/bays), polylines (major rivers/county lines), and non-interactive place labels directly on Leaflet's SVG/Canvas panes, plus a subtle lat/lng graticule covering the viewport.
- **Rationale**: Preserves 100% of existing pan, zoom, bounds fitting, marker clustering, spiderfy, accessibility, and bottom-sheet pin selection behavior with the smallest possible diff.
- **Alternatives Considered**:
  - *Custom D3/SVG map component*: Would require rewriting pan/zoom, projection math, clustering, spiderfy, and marker accessibility from scratch.
  - *Bundled raster PNG sprites*: Larger asset size, blurry when zoomed, and harder to recolor for Coastal Field-Dex daylight contrast.
  - *TopoJSON + `topojson-client`*: Saves a few KB over simplified GeoJSON, but adds a new runtime dependency; plain simplified GeoJSON clipped to the region and rounded to 3–4 decimal places (~50–150 KB raw, ~15–40 KB gzipped) keeps dependencies at zero.

### 2. Data Source, Coverage Padding, and Asset Placement
- **Decision**: Author a reproducible data-prep script (or documented generation step under `scripts/`) that extracts and simplifies Southwest Florida land, barrier islands, major water bodies, and county outlines from public-domain US Census Cartographic Boundary / TIGER/Line (and/or Natural Earth 10m) shapefiles/GeoJSON, clipped with generous padding around `swfl.json` bounds (e.g. `lat 24.9–28.2`, `lng -83.5–-80.2`) and rounded to 4 decimal places (`~11m` precision). Store the generated file at `frontend/src/features/map/data/swfl-basemap.json` and import it via static ES module import.
- **Rationale**:
  - Public-domain source data carries no API key, rate-limit, billing, or restrictive tile-usage terms.
  - Padding outside `swfl.json` bounds prevents clipped land edges when users pan slightly beyond the region center.
  - Static import from `src/features/map/data/` lets Vite inline/bundle it into app JS, so Workbox automatically precaches it for offline PWA use with zero changes to `vite.config.ts` `globPatterns` and zero extra requests.
  - Rounding coordinates to 4 decimal places preserves recognizable barrier islands (Sanibel, Captiva, Pine Island, Estero, Marco) while keeping the JSON compact.
- **Important**: Use a real, verified public-domain geographic extract (do not hand-draw rough fake polygons unless explicitly blocked by missing source access during implementation—if network access is unavailable while running the apply step, pause and flag it rather than fabricating inaccurate coastline geometry).

### 3. Coastal Field-Dex Visual Styling & Zoom Limits
- **Decision**: Style the bundled basemap with the app's existing palette:
  - Ocean / map canvas background: soft coastal gulf blue (`#cfe6f0`) set on `.leaflet-container` so water reads cleanly outdoors.
  - Land & barrier islands: crisp warm sand/sage fill (`#e8efe9`) with a high-contrast shoreline stroke (`#4a7c8c`, `1.25px`).
  - Inland water bodies (lakes/wide rivers, when present in the extract): match ocean blue (`#cfe6f0`) with a subtle shoreline stroke.
  - County boundary lines (optional subtle dashed line): `#8ca6ad` at low opacity.
  - Subtle lat/lng graticule lines: delicate semi-transparent gridlines (`#135a78` at ~`0.12` opacity) so water areas always feel spatially anchored.
  - Non-interactive reference labels (placed in a low-z pane below pins, pointer-events `none`): key regional anchors such as Fort Myers, Cape Coral, Sanibel Island, Pine Island, Charlotte Harbor, Naples, Marco Island, Estero Bay, and Gulf of Mexico.
  - Constrain map zoom to `minZoom={7}` and `maxZoom={13}` (keeping `default_zoom` from region metadata, clamped into `[7, 13]`) so users can inspect clusters and spiderfied docks cleanly without zooming endlessly into flat vector polygons.
- **Rationale**: High foreground/background contrast makes category-colored pins stand out unmistakably in bright outdoor sunlight.

### 4. Region Registry & Self-Contained Fallback
- **Decision**: Add a `REGION_BASEMAPS` map in `mapConfig.ts` (initially mapping `'swfl'` to the bundled SWFL GeoJSON and place labels). If a user selects a region ID without an entry in `REGION_BASEMAPS`, `<BundledBaseMapLayer />` renders the ocean background, lat/lng graticule, and a subtle dashed outline of `region.bounds` centered on the region's viewport—still zero external requests.
- **Rationale**: Supports the multi-region architecture without coupling future region onboarding to external tiles.

### 5. Attribution & Cleanup
- **Decision**: Replace `MAP_TILE_URL` and `MAP_TILE_ATTRIBUTION` with a concise data provenance attribution string referencing the public-domain source dataset (e.g., `Public-domain coastline data (US Census / Natural Earth)`) and remove all references to `basemaps.cartocdn.com` and CARTO from source and tests.

## Risks / Trade-offs

- **[Risk] No street/canal/dock-level zoom detail** → Acceptable trade-off explicitly chosen to avoid external tile servers, API keys, auth, billing, and self-hosted tile infrastructure. Landmark labels, coordinates, and `location_label` in `SelectedSightingSheet` give anglers clear spot context.
- **[Risk] Slightly larger JS bundle** → Mitigated by clipping to padded SWFL bounds, simplifying geometries, and rounding coordinates to 4 decimals (target `< 150 KB` raw / `< 40 KB` gzipped). If bundle size grows later as more regions are added, switch `REGION_BASEMAPS` entries to dynamic `import()` per region and add `**/*.json` or chunk precaching.
- **[Risk] Source coastline download requires internet during build/data-prep step** → Once generated and committed to `frontend/src/features/map/data/swfl-basemap.json`, builds, tests, CI/CD, and runtime require zero external geographic downloads.
- **[Risk] Leaflet SVG/GeoJSON rendering in jsdom tests** → Standard Leaflet SVG renderer works cleanly in jsdom without tile loading; verify markers, clustering, and GeoJSON layers in `SightingsMapPage.test.tsx`.

## Migration Plan

1. Generate and commit the simplified SWFL GeoJSON basemap dataset (`frontend/src/features/map/data/swfl-basemap.json`) and record its provenance.
2. Update `mapConfig.ts`, add `BundledBaseMapLayer.tsx`, update `SightingsMapPage.tsx` (remove `<TileLayer />`), and add `.leaflet-container` ocean styling in `index.css`.
3. Update `SightingsMapPage.test.tsx` to verify zero tile layers, rendered GeoJSON basemap paths/labels, and fallback behavior for a region without bundled geometry.
4. Run `npm run typecheck`, `npm test`, and `npm run build` in `frontend/`, inspect the bundle size delta, and manually verify panning/zooming/offline loading in the browser.
5. Rollback (if ever desired) is a single git revert restoring `<TileLayer />` in `SightingsMapPage.tsx` and `MAP_TILE_URL` in `mapConfig.ts`.
