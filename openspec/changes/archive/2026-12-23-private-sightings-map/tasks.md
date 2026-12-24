# Tasks

## 1. Private Geo-Sightings API Endpoint

- [x] 1.1 Implement `GET /regions/{region_id}/sightings/map` Lambda handler (`backend/handlers/sightings_map.py`) querying `user-sightings` GSI `by-user-region` scoped strictly to the JWT `user_id`, filtering out non-geo-tagged sightings, hydrating species display metadata from `region-species`, presigning thumbnail GET URLs, and omitting coordinates from server logs, and verify `pytest` tests confirm per-user isolation and filtering of sightings without GPS
- [x] 1.2 Wire `GET /regions/{region_id}/sightings/map` into `infra/main/api.tf` with least-privilege DynamoDB read and S3 read IAM policies, and verify `terraform validate` passes

## 2. Interactive Regional Map View (Leaflet)

- [x] 2.1 Add `leaflet`, `react-leaflet`, `@types/leaflet`, and clustering dependencies to `frontend/package.json` and build `frontend/src/features/map/SightingsMapPage.tsx` centered on the active region's default viewport using CartoDB Voyager / OpenStreetMap tiles with high-contrast category-colored markers, clustering/spiderfy, and an empty-state prompt when zero geo-tagged sightings exist, and verify `npm run typecheck` and component render tests pass
- [x] 2.2 Implement client-side map filters (habitat `All`/`Land`/`Water`, wildlife category, and unlocked species selector), pin count badge, and "Fit to My Pins" control, and verify unit/component tests confirm filtering updates visible pins without extra API requests
- [x] 2.3 Implement the mobile-friendly `SelectedSightingSheet` detail overlay showing the sighting thumbnail, species common name, dex #, date, location label, notes, and a "View Species" navigation link to `/regions/{region_id}/species/{scientific_name}`, and wire the Map route into the PWA navigation shell, verifying component tests cover pin selection and navigation

## 3. End-to-End Integration Check

- [x] 3.1 Run backend `pytest`, `terraform validate`, and frontend `npm test && npm run build`, verifying all checks pass cleanly
