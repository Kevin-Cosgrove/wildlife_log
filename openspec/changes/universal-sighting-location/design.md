# Design

## Context

See `proposal.md` for motivation and scope, and the delta specs under `specs/` for behavioral requirements.

Current code inspection confirmed:
- `POST /regions/{region_id}/sightings` ([sightings.py](file:///home/developer/wildlife_log/backend/handlers/sightings.py#L85-L102)) and `PATCH /sightings/{sighting_id}` ([sightings.py](file:///home/developer/wildlife_log/backend/handlers/sightings.py#L734-L748)) already validate, persist, and remove `lat`/`lng`.
- `photoPrep.ts` extracts EXIF before canvas compression via `exifr.parse(file, { gps: true, pick: [...] })`.
- `LogSightingPage.tsx` hides the GPS badge when `lat`/`lng` are `null`, giving users no feedback or way to add coordinates.
- `SpeciesDetailPage.tsx` edits `observed_at`, `location_label`, and `notes`, without `lat`/`lng` in `UpdateSightingPayload` or the inline form.
- The repo now has a self-contained offline Leaflet base map (`BundledBaseMapLayer` + `REGION_BASEMAPS` + `resolveRegionViewport` in `frontend/src/features/map/`).

## Goals / Non-Goals

**Goals:**
- One identical, device-agnostic location workflow for every phone and browser (no User-Agent checks, no Pixel-specific or iOS-specific branches).
- Reuse `BundledBaseMapLayer` so pin placement works offline with zero third-party requests, API keys, auth, or billing.
- Make missing GPS impossible to miss before saving and easy to backfill later on existing sightings.
- Zero backend changes and zero new npm dependencies.

**Non-Goals:**
- Device detection or platform-specific instructions for bypassing OS photo pickers.
- Reverse geocoding (turning `lat`/`lng` into street names or city labels) — that would require an external API.
- Street/dock-level imagery inside the mini picker map.
- Automatic background geolocation tracking without user action.

## Decisions

### 1. Best-Effort `exifr.gps()` Fallback
- **Decision**: Inside `defaultExifParser` in `photoPrep.ts`, keep the fast `exifr.parse(file, { gps: true, pick: [...] })` call first; if `latitude` or `longitude` is missing/invalid, invoke `exifr.gps(file)` and merge valid coordinates into the returned `RawExifData`.
- **Rationale**: Some cameras and formats store GPS blocks outside the picked subset or parse cleanly through `exifr.gps()`. Wrapping the fallback in `try/catch` guarantees uploads never fail.
- **Alternative Considered**: Reading the full EXIF/XMP/IPTC payload with no `pick` list → Slightly heavier/slower on mobile and still doesn't help when an OS photo picker strips GPS before the browser sees the file.

### 2. Shared `LocationPicker` Component (`frontend/src/features/map/LocationPicker.tsx`)
- **Decision**: Build a single reusable controlled component accepting:
  - `regionId: string`
  - `region?: RegionMetadata | null`
  - `value: { lat: number | null; lng: number | null }`
  - `source: 'exif' | 'gps' | 'manual' | 'none'` (display badge only)
  - `onChange: (next: { lat: number | null; lng: number | null }, nextSource: 'gps' | 'manual' | 'none') => void`
  - `onValidationChange?: (hasError: boolean) => void`
  - Optional `geolocationProvider` prop (for clean unit tests without brittle global mocks).
- **UI**:
  - Compact status line always visible:
    - With coords: green pill showing `Private pin: <lat>, <lng>` plus source label (`from photo EXIF`, `from current location`, or `set manually`).
    - Without coords: muted amber/coastal pill showing `No GPS found in photo (optional)` (or `No map pin set (optional)` when editing existing sightings).
  - Row of >= 44px touch-target action buttons:
    - **Use Current Location** — calls `navigator.geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 })`, rounds to 6 decimals, updates pin, and displays a friendly non-blocking message if permission is denied, unavailable, or times out.
    - **Pick on Map** / **Hide Map** — toggles an inline compact (`h-[240px]`) `<MapContainer>` reusing `<BundledBaseMapLayer />` with click-to-place (`useMapEvents({ click })`) and a draggable/visible pin marker centered on the current pin (if set) or the active region viewport (if unset).
    - **Clear Pin** (shown when coordinates are set) — resets `lat: null, lng: null`.
  - Collapsible or compact **Coordinates (optional)** row with Latitude (`-90` to `90`) and Longitude (`-180` to `180`) inputs. Validate that both are blank or both are valid numbers in range; show inline validation text and prevent form submission when half-filled or out of range.
- **Rationale**: Keeps the confirm screen and species edit form uncluttered by defaulting the mini map to collapsed while keeping GPS status and 1-tap actions immediately visible.

### 3. Single Source of Truth for Confirm and Edit Flows
- **Decision**:
  - In `LogSightingPage.tsx`: initialize `pickedLat`/`pickedLng` from `prepared.metadata.lat`/`lng` (and `locationSource` to `'exif'` if both present, else `'none'`). Always render `<LocationPicker />` inside the confirm form (passing `regionId` and optional `region` metadata if available, falling back gracefully to `resolveRegionViewport` defaults for `swfl`). Submit the picked/cleared `lat`/`lng` in `CreateSightingPayload`.
  - In `SpeciesDetailPage.tsx`: extend `UpdateSightingPayload` with `lat?: number | null` and `lng?: number | null`. On each timeline card, show a compact `MapPin` badge (`Pinned` / `No pin`) so users immediately see which sightings appear on the map. In the inline edit form, initialize `editLat`/`editLng` from `sighting.lat`/`sighting.lng` and send them on save so existing sightings can be pinned, moved, or cleared without deleting/re-uploading.
- **Rationale**: Eliminates the dead end where users discover a photo had no GPS only after saving it.

### 4. Privacy & Logging
- **Decision**: Keep all coordinate display and processing strictly client-side (or inside authenticated `POST`/`PATCH` bodies). Never log coordinates to console or analytics. Geolocation is only requested when the user explicitly taps **Use Current Location**.

## Risks / Trade-offs

- **[Risk] User taps `Use Current Location` while at home reviewing an old photo** → Label clearly reads "Use Current Location" (not auto-applied), and tapping **Pick on Map** or **Clear Pin** lets users correct it immediately.
- **[Risk] Inline Leaflet map inside a form looks cramped on 375px screens** → Collapse the mini map by default behind a **Pick on Map** toggle; when opened, give it a generous `h-[240px]` full-width container with `minZoom`/`maxZoom` from `mapConfig.ts`.
- **[Risk] Leaflet map container inside collapsible panel renders slightly off-center** → Because `<MapContainer>` mounts fresh when toggled open, Leaflet measures the visible container automatically on mount.
- **[Risk] Half-entered manual lat/lng causes backend HTTP 400** → Client validates that both fields are empty or both are valid finite numbers in range before enabling/submitting Save.
- **[Risk] Insecure HTTP context in local dev disables `navigator.geolocation`** → Handle missing `navigator.geolocation` or permission errors gracefully with a non-blocking message while keeping **Pick on Map** and manual inputs fully usable.

## Migration Plan

1. Add `exifr.gps()` fallback in `photoPrep.ts` + tests.
2. Add reusable `LocationPicker.tsx` + tests reusing `BundledBaseMapLayer`.
3. Wire `LocationPicker` into `LogSightingPage.tsx` + update `LogSightingPage.test.tsx`.
4. Extend `UpdateSightingPayload`, wire `LocationPicker` into `SpeciesDetailPage.tsx` + update `SpeciesDetailPage.test.tsx`.
5. Run `npm --prefix frontend run typecheck && npm --prefix frontend test && npm --prefix frontend run build`.
6. No backend deploy or data migration required; rollback is a pure frontend git revert.
