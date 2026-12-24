# Proposal

## Why

Modern mobile browsers and system photo pickers (such as Android 13+ on Google Pixel, messaging-app copies, and screenshots) frequently strip EXIF GPS tags before handing a selected photo to a web app—even when the original photo shows a location in the phone's gallery. Because our upload confirmation screen silently omits GPS status when extraction returns `null`, and the sighting editor does not expose coordinate editing, users end up with zero pins on their private map without knowing why or having a way to set a pin.

## What Changes

- Keep one single, universal location experience across all phones and browsers (no device-specific branches or instructions).
- Add a best-effort `exifr.gps()` fallback during client-side EXIF extraction so valid GPS coordinates stored outside the picked tag subset are still captured automatically when the browser provides them.
- Add a reusable `LocationPicker` component backed by our existing self-contained bundled offline regional map (`BundledBaseMapLayer`) providing:
  - Clear status text ("Private GPS captured from photo", "Pin set manually", or "No GPS found in photo — optional").
  - **Use Current Location** button using the standard browser Geolocation API with friendly error handling.
  - **Tap-to-place / move pin** on an inline expandable bundled regional map (zero external tile requests, zero API keys, zero auth, zero billing).
  - Manual latitude / longitude numeric inputs with range validation (`lat -90..90`, `lng -180..180`, provided together or both empty).
  - **Clear Pin** control to remove coordinates cleanly.
- Wire `LocationPicker` into the **Log Sighting** confirm screen (`LogSightingPage.tsx`) so users see GPS status and can add, adjust, or clear private coordinates before saving.
- Wire `LocationPicker` into the **Species Detail** sighting editor (`SpeciesDetailPage.tsx`) and extend `UpdateSightingPayload` (`lat`/`lng` already supported by `PATCH /sightings/{sighting_id}`) so users can backfill, move, or clear private map pins on previously logged sightings.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `photo-upload-and-identification`: Update EXIF metadata extraction to include a best-effort GPS fallback and update the confirm-before-saving step to always surface private GPS status and universal controls (current location, tap-to-place pin on the bundled map, manual coordinates, clear) regardless of device or whether EXIF GPS was present.
- `wildlife-sightings`: Update sighting editing so users can add, modify, or clear private map coordinates (`lat`/`lng`) via the existing `PATCH /sightings/{sighting_id}` endpoint directly from the species detail timeline.

## Impact

- **Frontend (`frontend/src/features/`)**:
  - `upload/photoPrep.ts` & `photoPrep.test.ts`: Add `exifr.gps()` fallback inside `defaultExifParser` when `parse()` omits `latitude`/`longitude`.
  - `map/LocationPicker.tsx` & `map/LocationPicker.test.tsx`: New reusable location picker reusing `BundledBaseMapLayer` and `resolveRegionViewport` from `features/map/`.
  - `upload/LogSightingPage.tsx` & `upload/LogSightingPage.test.tsx`: Always render GPS status and `LocationPicker` on the confirm screen and submit chosen/cleared `lat`/`lng`.
  - `species/types.ts`, `species/SpeciesDetailPage.tsx`, & `species/SpeciesDetailPage.test.tsx`: Add optional `lat`/`lng` to `UpdateSightingPayload`, show pin indicator on timeline cards, and embed `LocationPicker` in the inline sighting edit form.
- **Backend / Infra / Dependencies**: None. Both `POST /regions/{region_id}/sightings` and `PATCH /sightings/{sighting_id}` already validate, persist, and clear `lat`/`lng`. No new npm packages required.
