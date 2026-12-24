# photo-upload-and-identification Specification

## Purpose

Defines client-side photo preparation with EXIF capture metadata extraction, authenticated presigned uploads, visual AI species identification with regional validity checking, and the user confirm-or-pick workflow prior to saving a sighting.

## Requirements

### Requirement: Mobile camera and gallery photo intake with EXIF extraction
The frontend SHALL allow users to capture a new photo or select an existing photo from their device camera roll, extract original capture timestamp and GPS coordinates from EXIF metadata when present, and compress the image before upload without failing if EXIF metadata is absent.

#### Scenario: Selecting a previously taken photo with GPS and date EXIF
- **WHEN** a user selects a photo taken earlier on a boat that contains EXIF `DateTimeOriginal` and GPS coordinates
- **THEN** the client extracts the original capture timestamp and latitude/longitude, compresses the image for upload, and pre-fills the sighting date and location fields

#### Scenario: Uploading a photo without EXIF metadata
- **WHEN** a user uploads a screenshot or stripped image lacking EXIF data
- **THEN** upload proceeds normally using the current timestamp as default and leaves GPS coordinates optional

### Requirement: Scoped presigned upload URLs with validation
The API SHALL expose `POST /uploads/presign` to issue short-lived direct-to-storage upload URLs scoped to the authenticated user under the temporary `tmp/{user_id}/` prefix while enforcing allowed image content types and maximum file size limits.

#### Scenario: Requesting a valid JPEG upload URL
- **WHEN** an authenticated user requests a presigned URL for an allowed image MIME type (`image/jpeg`, `image/png`, `image/webp`) within the size limit
- **THEN** the API returns a short-lived upload URL and an `upload_key` under `tmp/{user_id}/`

#### Scenario: Rejecting unsupported file types or oversized uploads
- **WHEN** a client requests a presigned URL for a non-image MIME type or a file exceeding the configured maximum byte size
- **THEN** the API rejects the request with HTTP 400 and a descriptive error message

### Requirement: AI visual identification with runner-up candidates
The API SHALL expose `POST /regions/{region_id}/identify` accepting a user-owned `upload_key`, analyzing the uploaded image via visual AI, and returning the top species candidate (common name, normalized canonical scientific name, confidence score, category, habitat type) along with up to three plausible runner-up candidates.

#### Scenario: Identifying a clear Southwest Florida fish photo
- **WHEN** an authenticated user submits an uploaded photo of a Common Snook to `POST /regions/swfl/identify`
- **THEN** the API returns `valid_in_region: true`, the top match with canonical scientific name `centropomus-undecimalis` and confidence score, plus up to 3 runner-up candidates and whether it matches a seeded catalog slot or is a bonus discovery

#### Scenario: Preventing cross-user upload key access
- **WHEN** a user submits an `upload_key` that does not belong to their `tmp/{user_id}/` prefix
- **THEN** the API rejects the request with HTTP 403

### Requirement: Regional wildlife validity enforcement
When the uploaded image depicts a non-wildlife subject (such as a pet, person, or inanimate object) or a wild species not known to occur in the selected region (neither native, migratory, nor established invasive), `POST /regions/{region_id}/identify` SHALL return `valid_in_region: false` with a clear user-facing explanation, and the UI SHALL display that message without unlocking any Pokédex entry.

#### Scenario: Uploading an out-of-region species
- **WHEN** a user uploads a photo of a Polar Bear while Southwest Florida is selected
- **THEN** the API returns `valid_in_region: false` with a friendly message explaining that the species is not found in Southwest Florida, and no Pokédex entry is created or unlocked

#### Scenario: Uploading a domestic pet or non-animal photo
- **WHEN** a user uploads a photo of a house dog or boat dock with no wild animal
- **THEN** the API returns `valid_in_region: false` with a clear message explaining that no valid Southwest Florida wildlife was detected and allows the user to retry with another photo

### Requirement: Confirm-or-pick and manual species override before saving
Before saving a sighting or unlocking an entry, the UI SHALL display the uploaded photo alongside the AI top match (with confidence), 2–3 runner-up candidates, and a manual species entry/override option so the user confirms the exact species along with editable date, area label, and optional notes.

#### Scenario: User picks a runner-up lookalike
- **WHEN** the AI suggests Florida Water Snake as top match and Florida Cottonmouth as runner-up #2, and the user selects runner-up #2 and clicks Confirm
- **THEN** the sighting confirmation request submits the user-selected species rather than the rejected top match

#### Scenario: User enters a manual species override
- **WHEN** the user types a different wildlife species name in the manual override field and confirms
- **THEN** the backend validates the species name and regional occurrence before saving or returning a clear out-of-region validation message
