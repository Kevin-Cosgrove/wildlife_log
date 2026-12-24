# Tasks

## 1. Presigned Photo Upload Backend

- [x] 1.1 Implement `POST /uploads/presign` Lambda handler (`backend/handlers/uploads.py`) validating image MIME types (`image/jpeg`, `image/png`, `image/webp`) and maximum byte size, returning a short-lived S3 presigned PUT URL under `tmp/{user_id}/{upload_id}.{ext}`, and verify `pytest` tests pass for valid, oversized, and unsupported-MIME requests

## 2. Gemini Vision Identification and Regional Validation

- [x] 2.1 Add `google-genai`, `pydantic`, and `Pillow` to `backend/pyproject.toml` and implement `backend/services/gemini_client.py` (SSM `SecureString` key loader with cold-start caching, structured `identify_wildlife_image`, and `validate_manual_species`), and verify unit tests with mocked Gemini responses cover seeded match, bonus species, out-of-region rejection, and non-wildlife rejection
- [x] 2.2 Implement `POST /regions/{region_id}/identify` Lambda handler (`backend/handlers/identify.py`) verifying `tmp/{user_id}/` prefix ownership, reading the uploaded image from S3, invoking Gemini Vision for top match + up to 3 runner-ups + regional validity check, and cross-referencing `RegionSpecies`, and verify `pytest` tests cover HTTP 403 cross-user key attempts, valid matches, and friendly out-of-region rejections

## 3. Grounded Species Enrichment Cache

- [x] 3.1 Implement `backend/services/enrichment.py` to check `Species` (global) and `RegionSpecies` (regional enrichment) by canonical `scientific_name`, calling Gemini with `google_search` grounding only on cache miss, validating all global (`size_summary`, `weight_summary`, `blurb`, `safety_note`, `is_venomous_or_hazardous`, `citations`) and regional (`native_status`, `regional_habitat`, `regulation_note`) fields with Pydantic before writing, and verify `pytest` tests confirm cache hits make zero Gemini calls and transient failures leave no partial cache writes

## 4. Sightings Persistence, Unlocking, Bonus Discoveries, and Detail Endpoints

- [x] 4.1 Implement `POST /regions/{region_id}/sightings` (`backend/handlers/sightings.py`) to validate manual overrides, invoke cache-first enrichment, auto-register unlisted valid species as regional Bonus Discoveries (atomic bonus dex number), promote the S3 photo from `tmp/` to permanent storage + generate a Pillow thumbnail, write `UserSightings` and `UserUnlocks`, and return `newly_unlocked` + full species profile, and verify `pytest` tests cover first unlock, bonus discovery, and repeat sightings
- [x] 4.2 Implement `GET /regions/{region_id}/species/{scientific_name}`, `PATCH /sightings/{sighting_id}`, `PUT /regions/{region_id}/unlocks/{scientific_name}/trophy`, and `DELETE /sightings/{sighting_id}` (promoting next remaining photo on trophy deletion and re-locking if last sighting is deleted), enforcing strict `user_id` ownership and spoiler protection (HTTP 403 on locked species), and verify `pytest` tests cover every endpoint and edge case
- [x] 4.3 Wire all new routes (`POST /uploads/presign`, `POST /regions/{region_id}/identify`, `POST /regions/{region_id}/sightings`, `GET /regions/{region_id}/species/{scientific_name}`, `PATCH /sightings/{sighting_id}`, `DELETE /sightings/{sighting_id}`, `PUT /regions/{region_id}/unlocks/{scientific_name}/trophy`) into `infra/main/api.tf` with 512MB/30s Lambda config and least-privilege IAM policies, and verify `terraform validate` passes

## 5. Mobile Photo Upload, Confirm-or-Pick, Unlock Reveal, and Species Detail UI

- [x] 5.1 Implement client-side photo utilities (`frontend/src/features/upload/photoPrep.ts`) using `exifr` to extract `DateTimeOriginal` and GPS coordinates prior to `<canvas>` JPEG compression (max 1600px), and verify unit tests cover images with EXIF, without EXIF, and resize bounds
- [x] 5.2 Build the Upload & Confirm-or-Pick flow (`frontend/src/features/upload/`): camera/camera-roll picker, direct S3 upload progress, out-of-region/non-wildlife friendly message screen, candidate picker (top match with confidence + runner-ups + manual species override input), and editable date, area label, and notes form, and verify component tests cover picking a runner-up, manual override, and out-of-region rejection
- [x] 5.3 Build the Coastal Field-Dex Unlock Reveal animation and Species Detail + Sighting Timeline page (`frontend/src/features/species/`): hero trophy photo, size/weight/habitat/blurb, Native/Invasive, Safety/Venomous, and Protected/Regulation badges, citations, chronological sighting cards, inline edit/delete sighting controls, and "Set as Trophy Photo" action, and verify component tests cover unlocked rendering, sighting edits, trophy swap, and delete-to-relock flow

## 6. End-to-End Integration Check

- [x] 6.1 Run backend `pytest`, `scripts/build_backend.sh`, `terraform validate`, and frontend `npm test && npm run build`, verifying all checks pass cleanly
