# Design

## Context

See `proposal.md` for motivation and scope, and `specs/{photo-upload-and-identification,species-enrichment-cache,wildlife-sightings}/spec.md` for behavioral requirements.

This change builds on the private S3 photo bucket (with 24-hour `tmp/` lifecycle), DynamoDB tables (`species`, `region-species`, `user-unlocks`, `user-sightings`), the read-only SSM `SecureString` Gemini API key reference (`/schoolhouse-rock-prod/gemini-api-key`), and Cognito JWT API Gateway from `aws-foundation-and-auth`, plus the seeded Southwest Florida catalog from `regional-pokedex-catalog`.

## Goals / Non-Goals

**Goals:**
- Deliver fast, reliable mobile photo uploads even on weak coastal cell service (client-side resize + EXIF extraction before upload).
- Keep Gemini API latency and grounding costs low via the two-stage flow: fast Gemini Vision identification first, and Google Search-grounded enrichment strictly on cache misses.
- Guarantee spoiler safety, per-user isolation on photos/sightings, and permanent reuse of grounded species data across users and regions.
- Handle real-world edge cases cleanly: lookalike species (confirm-or-pick), manual overrides, out-of-region/non-wildlife photos, bonus discoveries, repeat sightings, and trophy photo swaps.

**Non-Goals:**
- Interactive geographic map visualization of sightings (implemented in `private-sightings-map`, which reads the `lat`/`lng` saved by this change).
- Offline background upload queues with IndexedDB sync (v1 supports taking photos offline and uploading later from the camera roll with original EXIF date/GPS preserved).
- Public sharing of sightings or species leaderboards.

## Decisions

### 1. Client-Side EXIF Extraction & Image Compression
- **Decision**: In the browser, parse EXIF metadata (`DateTimeOriginal`, `latitude`, `longitude`) from the raw selected file using `exifr` *before* resizing. Then resize/compress via an offscreen HTML `<canvas>` to JPEG (max 1600px on the longest edge, quality ~0.82, typically 150–400 KB) and PUT directly to S3 using the presigned URL from `POST /uploads/presign`.
- **Rationale**: Resizing via canvas strips EXIF and reduces 8–12 MB iPhone photos by ~95%, making uploads reliable over weak coastal 4G while keeping original capture date & GPS intact.
- **Alternatives Considered**:
  - *Uploading full raw 12 MB HEIC/JPEG through API Gateway*: Hits API Gateway's 10 MB payload limit and fails on slow boat connections.
  - *Server-side EXIF extraction only*: Requires uploading full original files first.

### 2. Two-Stage Gemini Developer API Pipeline (`google-genai` SDK)
- **Decision**: Use the official Python `google-genai` SDK with the API key loaded once per Lambda cold start from the configured SSM Parameter Store path (`GEMINI_API_KEY_SSM_PARAM`, defaulting to `/schoolhouse-rock-prod/gemini-api-key`, `WithDecryption=True`, cached in module memory) via read-only `ssm:GetParameter` IAM permission on `arn:aws:ssm:us-east-1:904081141217:parameter/schoolhouse-rock-prod/gemini-api-key`.
  - **Stage 1 — Identify (`POST /regions/{region_id}/identify`)**: Call `gemini-2.5-flash` with the image bytes (read from `tmp/{user_id}/...` in S3), active region name/description, and structured JSON output (`response_schema` via Pydantic):
    - `is_wildlife: bool`
    - `valid_in_region: bool`
    - `rejection_reason: str | None` (populated with a friendly message when `valid_in_region` is false)
    - `candidates: list[{ common_name, scientific_display_name, scientific_name_slug, confidence (0-1), category, habitat_type, brief_distinguishing_note }]` (1 top match + up to 3 runner-ups).
    - Cross-reference each candidate's `scientific_name_slug` against `RegionSpecies` (batch-get) to tag whether it maps to a seeded slot (`dex_number`) or would be a `bonus` discovery. Do NOT leak locked catalog names for non-candidates.
  - **Stage 2 — Enrich on Cache Miss (inside `POST /regions/{region_id}/sightings`)**:
    - Validate manual overrides (if the user typed a custom species name instead of picking an AI candidate, run a fast Gemini text validation call to normalize to canonical `scientific_name_slug` and verify occurrence in `region_id`).
    - Look up `Species` by `scientific_name` and `RegionSpecies` by `(region_id, scientific_name)`.
    - If `Species` is missing OR `RegionSpecies.region_enriched_at` is missing, invoke `gemini-2.5-flash` with `tools=[{"google_search": {}}]` to ground facts in live web search, extracting structured JSON for global fields (`size_summary`, `weight_summary`, `blurb`, `safety_note`, `is_venomous_or_hazardous`) and regional fields (`native_status`, `regional_habitat`, `regulation_note`), plus grounding citations from `grounding_metadata.grounding_chunks`.
    - Validate with Pydantic before persisting to DynamoDB so partial/malformed responses are never cached.
- **Note on Structured Output + Google Search Grounding**: If combining strict `response_schema` with `google_search` encounters SDK/API constraints on a given Gemini version, use a grounded search call returning JSON-formatted output validated by Pydantic (with a single fast JSON-repair retry if needed) rather than relaxing validation.
- **Alternatives Considered**:
  - *Single-stage identify + grounded search on every upload*: Wastes web searches on repeat sightings, cached species, and misidentified top matches.
  - *Vertex AI*: Requires a separate GCP project and IAM service-account federation from AWS.

### 3. Photo Promotion, Thumbnails & Privacy
- **Decision**: On sighting confirmation, copy `tmp/{user_id}/{upload_id}.jpg` to `users/{user_id}/sightings/{sighting_id}/original.jpg`, generate a 480px WebP/JPEG thumbnail via `Pillow` saved to `users/{user_id}/sightings/{sighting_id}/thumb.jpg`, and delete the `tmp/` object. All photo reads use short-lived (15 min) presigned S3 GET URLs generated only after verifying `user_id` ownership.
- **Lambda Timeout & Memory**: Configure `identify` and `sightings` Lambdas with `memory_size = 512` MB and `timeout = 30` seconds to comfortably accommodate Pillow thumbnailing + occasional cold-start grounded Gemini enrichment.

### 4. Bonus Discovery Dex Numbering & Transactional Integrity
- **Decision**: Pre-seeded catalog entries use dex numbers `1..N` (e.g., `1..135`). Bonus discoveries start at `1001` (or `next_bonus_dex_number` atomically incremented on the `Regions` item via DynamoDB `ADD next_bonus_dex_number :one`). This avoids any dex number collisions if the curated seed catalog grows from 135 to 200 later!
- **Sighting Writes**: Use `PutItem` on `UserSightings` and conditional `UpdateItem` on `UserUnlocks` (`ADD sighting_count :one`, `SET last_seen_at = :ts, first_seen_at = if_not_exists(first_seen_at, :ts), trophy_photo_key = if_not_exists(trophy_photo_key, :photo)`), detecting `newly_unlocked` cleanly via `ReturnValues="ALL_OLD"`.

### 5. Reverse Geocoding Optional Area Label
- **Decision**: When EXIF GPS coordinates are extracted, keep exact `lat`/`lng` stored privately on the sighting and allow the user to enter or edit a human-friendly `location_label` (e.g., "Pine Island Sound" or "Sanibel Causeway"). Optionally resolve a default city/area suggestion client-side or server-side cleanly without blocking submission if offline/throttled.

## Risks / Trade-offs

- **[Risk] Gemini Vision occasionally returns a subspecies or synonym scientific name that doesn't exactly match our seeded binomial** → Include canonical binomial normalization rules in the Gemini prompt ("always return standard species-level binomial `Genus species`, no subspecies") and match against both `scientific_name` and normalized `common_name` fallback within `RegionSpecies` for the active region.
- **[Risk] Concurrent first-ever unlocks of the same species by two users** → Both enrich and upsert the same `scientific_name` key idempotently (`PutItem` / `UpdateItem`); last writer wins with equivalent grounded facts, zero corruption.
- **[Risk] Sighting deletion leaving an orphaned trophy photo key** → On `DELETE /sightings/{sighting_id}`, if the deleted sighting was the current `trophy_photo_key` and other sightings remain, automatically promote the most recent remaining sighting's photo as the new `trophy_photo_key`; if zero sightings remain, delete the `UserUnlocks` item.

## Migration Plan

1. Ensure `aws-foundation-and-auth` and `regional-pokedex-catalog` are deployed (the existing SSM parameter `/schoolhouse-rock-prod/gemini-api-key` is already wired read-only).
2. Deploy the new Python Lambda handlers (`uploads`, `identify`, `sightings`, `species-detail`) and API routes via `scripts/deploy.sh`.
3. Verify end-to-end with three real test photos: (a) a seeded SWFL species (first unlock + repeat sighting), (b) a valid unlisted SWFL species (bonus discovery), and (c) a non-SWFL photo (friendly rejection message).
