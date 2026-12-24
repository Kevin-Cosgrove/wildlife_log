# Design

## Context

See `proposal.md` for motivation and scope, and `specs/sightings-map/spec.md` for behavioral requirements.

This change builds on the `user-sightings` GSI `by-user-region`, the `regions` viewport metadata (`center_lat`, `center_lng`, `default_zoom`, `bounds`), the thumbnail S3 objects saved by `ai-identification-and-sightings`, and the Map tab placeholder in `pwa-app-shell`.

## Goals / Non-Goals

**Goals:**
- Zero ongoing map-tiling billing or API key management by using Leaflet with free Carto Voyager / OpenStreetMap tiles.
- Strictly enforce per-user GPS privacy in DynamoDB queries using `user_region_key = "${user_id}#${region_id}"` derived exclusively from Cognito JWT claims.
- Keep mobile map interaction crisp and readable outdoors (distinct high-contrast category marker colors, clustering for repeat catches in the same bay/canal, and a bottom-sheet detail card rather than cramped map popups on small screens).

**Non-Goals:**
- Offline map tile caching (downloading GBs of vector tiles is unnecessary for v1; map tiles load online with graceful fallback if offline).
- Manual pin-dropping/map-picking during sighting upload (v1 plots EXIF-extracted coordinates and any edited coordinates saved on sightings; manual map pin picker can be added as a small follow-up if desired).
- Heatmaps or shared/public community maps (strictly private per user).

## Decisions

### 1. Map Library & Free Tile Provider
- **Decision**: Use `leaflet` + `react-leaflet` + `react-leaflet-cluster` (or `leaflet.markercluster`) with CartoDB Voyager raster tiles (`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png`, proper OSM/CARTO attribution) — high-contrast coastal water/land rendering ideal for Southwest Florida bays, barrier islands, and canals.
- **Alternatives Considered**:
  - *Mapbox GL JS / Google Maps Platform*: Requires billing setup, API keys, and usage quotas.
  - *Plain OpenStreetMap standard tiles*: Lower daylight contrast on mobile water features and stricter tile-usage policy for apps.

### 2. Querying `UserSightings` by User + Region
- **Decision**: `GET /regions/{region_id}/sightings/map` queries `user-sightings` GSI `by-user-region` where `user_region_key = "${user_id}#${region_id}"`, filters in memory to records with non-null `lat` and `lng`, batch-fetches species display metadata from `region-species` for the distinct `scientific_name` values present, and generates 15-minute presigned GET URLs for each sighting's `thumb_key`.
- **Rationale**: Single indexed DynamoDB query scoped strictly by `user_id` from JWT claims guarantees zero cross-user coordinate leakage and scales effortlessly to thousands of personal sightings.

### 3. Mobile-First Bottom Sheet for Selected Pin
- **Decision**: Render pin selection details in a dismissible bottom sheet overlay (`SelectedSightingSheet`) on mobile and a clean side/floating card on desktop, showing the sighting thumbnail, species common name, dex #, category/habitat badge, observation date, location label, notes, and a "View Species" button routing to the species detail page.
- **Rationale**: Standard Leaflet popups pan the map awkwardly and clip on 375px screens; a bottom sheet keeps touch targets >= 44px and shows the thumbnail cleanly.

### 4. Client-Side Filtering & Map Viewport Fitting
- **Decision**: Fetch all geo-tagged sightings for the active region once per map load and perform habitat, category, and species filtering client-side for instant responsiveness. Provide a "Fit to My Pins" button alongside automatic centering on the region's `center_lat`/`center_lng`/`default_zoom` (e.g., Fort Myers / Sanibel / Charlotte Harbor area for `swfl`: `26.52, -81.95, zoom 10`).

## Risks / Trade-offs

- **[Risk] Exact fishing spot coordinates accidentally logged in server logs or analytics** → Never log `lat`/`lng` values in Lambda structured logs (`sightings_map.py` logs only sighting count and `region_id`).
- **[Risk] Multiple sightings caught at the exact same dock or boat ramp overlapping on one pixel** → Enable marker clustering with spiderfy on maximum zoom so every overlapping catch remains individually tappable.
- **[Risk] Carto tile rate limiting under heavy usage** → Completely negligible for private invite-only family usage, and the tile URL is isolated in a single config constant for effortless swapping if needed.

## Migration Plan

1. Deploy `sightings_map` Lambda and `GET /regions/{region_id}/sightings/map` route via `scripts/deploy.sh`.
2. Deploy updated frontend bundle wiring the Map tab to the live Leaflet map view.
3. Verify with two separate Cognito test accounts that each user sees only their own pins on the Southwest Florida map, filters update markers cleanly, and tapping a pin navigates to the species detail view.
