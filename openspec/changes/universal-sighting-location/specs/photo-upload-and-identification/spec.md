# Spec Delta

## MODIFIED Requirements

### Requirement: Mobile camera and gallery photo intake with EXIF extraction
The frontend SHALL allow users to capture a new photo or select an existing photo from their device camera roll, extract original capture timestamp and GPS coordinates from photo metadata when available (with a secondary GPS extraction fallback), and compress the image before upload without failing if metadata is absent.

#### Scenario: Selecting a previously taken photo with GPS and date EXIF
- **WHEN** a user selects a photo taken earlier on a boat that contains EXIF `DateTimeOriginal` and GPS coordinates
- **THEN** the client extracts the original capture timestamp and latitude/longitude, compresses the image for upload, and pre-fills the sighting date and location fields

#### Scenario: Uploading a photo without EXIF metadata
- **WHEN** a user uploads a screenshot, messaging copy, or photo whose picker strips EXIF data
- **THEN** upload proceeds normally using the current timestamp as default and leaves GPS coordinates optional for the user to add or skip before saving

### Requirement: Confirm-or-pick and manual species override before saving
Before saving a sighting, the UI SHALL show the uploaded photo, AI top match (with confidence), 2–3 runner-up candidates, a manual species override, editable date/area/notes, and a uniform private map pin control across all devices showing whether GPS was captured and letting users set, move, or clear coordinates via current device location, tapping the bundled offline map, or manual entry.

#### Scenario: Confirming a photo with no extracted GPS using current location
- **WHEN** a user reaches the confirmation screen with a photo lacking EXIF GPS and activates "Use Current Location"
- **THEN** the UI requests browser geolocation permission, fills the private pin coordinates on success (or shows a non-blocking error if denied or unavailable), and submits those coordinates when saving

#### Scenario: Confirming a photo by placing a pin on the bundled map
- **WHEN** a user opens the inline regional map on the confirmation screen and taps a location
- **THEN** a preview pin is placed at those coordinates, the coordinates update in the location inputs, and saving persists the pin without issuing external map tile requests

#### Scenario: User picks a runner-up lookalike
- **WHEN** the AI suggests Florida Water Snake as top match and Florida Cottonmouth as runner-up #2, and the user selects runner-up #2 and clicks Confirm
- **THEN** the sighting confirmation request submits the user-selected species rather than the rejected top match

#### Scenario: User enters a manual species override
- **WHEN** the user types a different wildlife species name in the manual override field and confirms
- **THEN** the backend validates the species name and regional occurrence before saving or returning a clear out-of-region validation message
