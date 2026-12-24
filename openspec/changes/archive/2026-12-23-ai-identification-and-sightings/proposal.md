# Proposal

## Why

The core magic of the Wildlife Dex is snapping or uploading a photo from a boat or relocation job, having AI identify the animal and verify that it belongs in Southwest Florida, letting the user confirm or adjust the identification, permanently caching verified web-grounded species facts once per species, and unlocking the Pokédex entry while building a rich personal sighting journal over time.

## What Changes

- Implement direct-to-S3 photo upload with presigned upload URLs (`POST /uploads/presign`), client-side EXIF capture date & GPS coordinate extraction (prior to compression), and client-side image compression for fast uploads over weak mobile connections.
- Implement the two-stage Gemini Developer API (`google-genai` Python SDK) pipeline:
  1. **Identify (`POST /regions/{region_id}/identify`)**: Analyze the uploaded photo with Gemini Vision to return the top wildlife match (canonical scientific name, common name, confidence score) plus 2–3 runner-up candidates, and validate whether the animal is a valid wildlife species found in the active region (rejecting pets, non-animals, or out-of-region species with a friendly message).
  2. **Confirm, Enrich & Save (`POST /regions/{region_id}/sightings`)**: Accept the user's confirmed species choice (or manual override), check the global DynamoDB `Species` cache (and regional metadata in `RegionSpecies`), and on a cache miss run a Gemini + Google Search grounding query to populate and permanently cache average size (length/height), average weight, short blurb, safety/venomous note, citations, native/invasive status, local habitat, and regulation/protected note.
- Support hybrid regional discovery: if the confirmed species is valid for the region but not in the pre-seeded catalog, automatically create a regional Bonus Discovery entry.
- Support full repeat sighting history: first sighting unlocks the Pokédex entry with the user's photo as the hero/trophy image; subsequent sightings of the same species append timestamped sighting records with photo, editable date/location, and notes, and allow updating the trophy photo or deleting/editing a sighting.
- Implement authenticated species detail and sighting management endpoints (`GET /regions/{region_id}/species/{scientific_name}`, `PATCH /sightings/{sighting_id}`, `DELETE /sightings/{sighting_id}`, `PUT /regions/{region_id}/unlocks/{scientific_name}/trophy`).
- Build the mobile-first Upload & Confirm-or-Pick workflow, Pokédex Unlock Reveal animation, and Species Detail + Sighting Timeline UI in the React PWA.

## Capabilities

### New Capabilities
- `photo-upload-and-identification`: Client-side EXIF extraction and image compression, presigned photo uploads, AI visual wildlife identification with top match and runner-ups, regional validity verification, and user confirm-or-pick/manual-override workflow.
- `species-enrichment-cache`: Lazy, once-per-species web-grounded enrichment of global species facts and region-specific ecological/regulatory metadata cached permanently by canonical scientific name.
- `wildlife-sightings`: Pokédex entry unlocking with reveal experience, automatic regional bonus discovery creation, full repeat sighting history with notes and editable location, trophy photo management, and species detail view.

### Modified Capabilities
<!-- None — builds directly on aws-foundation-and-auth and regional-pokedex-catalog without altering prior capability contracts. -->

## Impact

- Adds Python Lambda handlers and services in `backend/handlers/` and `backend/services/` (`uploads.py`, `identify.py`, `enrichment.py`, `sightings.py`, `species_detail.py`), adding `google-genai` and `Pillow` dependencies.
- Adds API Gateway routes and Lambda IAM permissions (SSM `GetParameter` for Gemini key, S3 read/write/copy, DynamoDB read/write) in `infra/main/api.tf`.
- Adds React views and utilities in `frontend/src/features/upload/` and `frontend/src/features/species/` (camera/gallery picker, `exifr` EXIF parsing, canvas compression, confirm-or-pick modal, unlock reveal animation, species detail card, sighting timeline).
- Depends on `aws-foundation-and-auth` and `regional-pokedex-catalog`.
