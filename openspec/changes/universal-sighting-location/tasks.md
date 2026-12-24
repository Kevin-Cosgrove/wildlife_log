# Tasks

## 1. EXIF GPS Fallback Extraction

- [x] 1.1 Update `defaultExifParser` in `frontend/src/features/upload/photoPrep.ts` to fall back to `exifr.gps(file)` when `exifr.parse()` omits valid `latitude`/`longitude` (wrapped in `try/catch` so missing/corrupt metadata never blocks upload), and add unit test coverage in `frontend/src/features/upload/photoPrep.test.ts` verifying fallback extraction and graceful failure; verify `npm --prefix frontend test` passes

## 2. Reusable Offline Location Picker

- [x] 2.1 Create `frontend/src/features/map/LocationPicker.tsx` reusing `BundledBaseMapLayer` and `resolveRegionViewport` to display private pin status (`exif`, `gps`, `manual`, or `none`), a **Use Current Location** button (with injectable `geolocationProvider` and non-blocking error handling), an expandable **Pick on Map** inline Leaflet map with click-to-place pin and zero external tiles, validated manual latitude/longitude inputs, and **Clear Pin**; add unit tests in `frontend/src/features/map/LocationPicker.test.tsx` covering geolocation success/denial, map toggle + zero `.leaflet-tile` elements, manual input validation (half-filled & out-of-range), and clear; verify `npm --prefix frontend test` passes

## 3. Wire Location Picker into Upload and Edit Flows

- [x] 3.1 Update `frontend/src/features/upload/LogSightingPage.tsx` to always render `LocationPicker` on the confirmation screen (initialized from `preparedPhoto.metadata`), block save when manual coordinate validation reports an error, and submit the current/updated/cleared `lat` and `lng` in `CreateSightingPayload`; add/update tests in `frontend/src/features/upload/LogSightingPage.test.tsx` covering missing-EXIF notice, setting current location before confirm, and clearing an extracted EXIF pin; verify `npm --prefix frontend test` passes
- [x] 3.2 Extend `UpdateSightingPayload` in `frontend/src/features/species/types.ts` with optional `lat?: number | null` and `lng?: number | null`, display a compact pin status indicator (`Pinned` / `No pin`) on timeline cards in `frontend/src/features/species/SpeciesDetailPage.tsx`, and embed `LocationPicker` inside the inline sighting edit form so users can add, move, or clear coordinates via `PATCH /sightings/{sighting_id}`; update `frontend/src/features/species/SpeciesDetailPage.test.tsx` to cover adding coordinates to an unpinned sighting and clearing coordinates (`lat: null, lng: null`); verify `npm --prefix frontend test` passes

## 4. Integration Verification

- [x] 4.1 Run `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, and `npm --prefix frontend run build` and verify zero errors and zero new external map/tile URLs anywhere in `frontend/src/` or `frontend/dist/`
