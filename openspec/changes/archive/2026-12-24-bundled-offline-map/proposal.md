# Proposal

## Why

The private sightings map currently relies on external CartoDB Voyager raster tiles (`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png`). We want to eliminate every third-party map dependency, external tile request, authentication/API-key risk, billing risk, and separate tile-hosting requirement by rendering the regional base map entirely from bundled, static vector geometry committed directly in the frontend app.

## What Changes

- Remove the external `TileLayer` request to `basemaps.cartocdn.com` and CARTO attribution from the Map view.
- Add a compact, public-domain bundled regional base map dataset (Southwest Florida coastline, land/water polygons, major bays/barrier islands, county outlines, and optional major landmarks/labels) committed directly inside the frontend source so Vite bundles and Workbox precaches it automatically with the app shell.
- Render the bundled geometry client-side inside the existing Leaflet map container using crisp Coastal Field-Dex land, water, coastline, and subtle graticule styling, preserving pan, zoom, active region centering, marker clustering/spiderfy, client-side filtering, and the `SelectedSightingSheet` detail workflow.
- Provide a clean self-contained fallback canvas (ocean background, subtle lat/lng graticule, and region bounding-box outline) for any region that does not yet have a bundled geometry file, so adding future regions never reintroduces external tile dependencies.
- Update map tests to verify zero external tile layers/requests and verify bundled base geometry rendering alongside pins, clustering, filtering, and navigation.
- Note on detail level: this intentionally trades street- and dock-level imagery for a fast, daylight-readable, offline-capable regional overview map showing land, coast, bays, islands, and accurate sighting pin positions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sightings-map`: Update the regional interactive map requirement so the basemap renders purely from bundled local geographic data with zero runtime requests to third-party map/tile services, no API keys or auth, no payment, and no separate tile server hosting.

## Impact

- **Frontend (`frontend/src/features/map/`)**:
  - `mapConfig.ts`: Remove `MAP_TILE_URL` / `MAP_TILE_ATTRIBUTION` third-party tile constants; add Coastal Field-Dex basemap styling palette and region-to-geometry registry.
  - `SightingsMapPage.tsx`: Replace `<TileLayer />` with a new `<BundledBaseMapLayer />` component rendering local GeoJSON/TopoJSON polygons, lines, and optional geographic labels inside Leaflet.
  - New bundled data asset(s) under `frontend/src/features/map/data/` (e.g., `swfl-basemap.json`) plus attribution/provenance note for the public-domain source dataset (US Census Bureau Cartographic Boundary / TIGER/Line and/or Natural Earth).
  - `SightingsMapPage.test.tsx`: Update assertions from Carto Voyager tile URL to bundled base layer and zero external tile layers.
- **PWA / Build (`frontend/vite.config.ts`)**: No external runtime caching needed; importing the bundled JSON via Vite ensures Workbox automatically precaches it inside the JS bundle with zero separate tile hosting or CloudFront changes.
- **Backend / Infra**: No changes required. API routes, DynamoDB schema, Lambda handlers, and Terraform infrastructure are unaffected.
- **Dependencies**: Optional lightweight helper (`topojson-client` + `@types/topojson-client`) only if TopoJSON compression is used; plain simplified GeoJSON requires zero new runtime dependencies.
