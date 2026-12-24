# Proposal

## Why

For someone fishing across Southwest Florida waters and performing animal relocations, seeing *where* each species was caught or relocated turns the Wildlife Dex into an invaluable personal field map—while keeping exact GPS coordinates strictly private to the signed-in user so favorite fishing spots are never exposed to anyone else.

## What Changes

- Implement an authenticated `GET /regions/{region_id}/sightings/map` Python Lambda endpoint returning only the signed-in user's geo-tagged sightings for the selected region (with signed thumbnail URLs, species common name, category, habitat type, capture date, location label, private `lat`/`lng`, and notes).
- Build the private interactive map view in the Coastal Field-Dex PWA using Leaflet with free OpenStreetMap/Carto map tiles (no paid map API keys required):
  - Centers automatically on the active region's geographic bounds (defaulting to Southwest Florida) or fits to the user's visible pins.
  - Displays category-coded markers/clusters for all geo-tagged sightings belonging to the signed-in user.
  - Supports filtering pins by habitat (`All`, `Land`, `Water`), category (`Fish`, `Reptiles & Amphibians`, `Mammals`, `Birds`, `Invertebrates`), and unlocked species.
  - Opens a clean mobile-friendly pin detail card showing the sighting photo thumbnail, species name, date, location label, notes, and a direct link to the species Pokédex detail page.
  - Handles empty/no-GPS states clearly (explaining that sightings with EXIF GPS or pinned locations appear here).

## Capabilities

### New Capabilities
- `sightings-map`: User-private geographic sightings API and interactive regional map view with category/habitat/species filtering, marker clustering, and sighting pin detail cards.

### Modified Capabilities
<!-- None — builds cleanly on top of the sightings stored by ai-identification-and-sightings and region bounds from regional-pokedex-catalog. -->

## Impact

- Adds Python Lambda handler `backend/handlers/sightings_map.py` and route `GET /regions/{region_id}/sightings/map` in `infra/main/api.tf`.
- Adds Leaflet map dependencies (`leaflet`, `react-leaflet`, clustering plugin) and components under `frontend/src/features/map/`.
- Connects the existing Map navigation tab in `pwa-app-shell` to the live interactive map view.
- Depends on `aws-foundation-and-auth`, `regional-pokedex-catalog`, and `ai-identification-and-sightings`.
