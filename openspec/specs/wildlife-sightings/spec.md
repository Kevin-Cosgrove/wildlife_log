# wildlife-sightings Specification

## Purpose

Defines Pokédex entry unlocking, automatic regional bonus discovery registration, repeat timestamped sighting logging, trophy photo selection, and the unlocked species detail and sighting history experience.

## Requirements

### Requirement: First sighting unlocks Pokédex entry with reveal experience
When a user confirms a valid species they have not previously unlocked in the active region, `POST /regions/{region_id}/sightings` SHALL promote the uploaded photo from `tmp/` to a permanent user-scoped storage path, generate a thumbnail, create the `UserUnlocks` record (setting `sighting_count: 1` and the photo as `trophy_photo_key`), create the `UserSightings` record, and return `newly_unlocked: true` so the UI displays a Pokédex unlock reveal animation followed by the full species card.

#### Scenario: Unlocking a pre-seeded Southwest Florida species for the first time
- **WHEN** a user confirms their first Common Snook photo in `swfl`
- **THEN** the photo is persisted permanently, `UserUnlocks` records the unlock with `sighting_count: 1`, `POST /regions/swfl/sightings` returns `newly_unlocked: true` with the full species details, and the UI plays the Coastal Field-Dex unlock reveal

### Requirement: Automatic bonus entry creation for valid unlisted regional species
When a user confirms a species validated as occurring in the active region that is not present in the pre-seeded `RegionSpecies` catalog, the backend SHALL automatically register it in `RegionSpecies` with `is_bonus: true` and a sequential bonus dex number before recording the user's unlock and sighting.

#### Scenario: Discovering a valid unlisted Southwest Florida animal
- **WHEN** a user uploads and confirms a valid Southwest Florida wildlife species not included in `data/regions/swfl.json`
- **THEN** the backend creates a `RegionSpecies` entry marked `is_bonus: true`, enriches and caches its facts, unlocks it for the user, and displays a "Bonus Discovery" badge on the card

### Requirement: Repeat sightings append timestamped field journal entries
When a user confirms a photo of a species they have already unlocked in the active region, the backend SHALL create a new timestamped `UserSightings` entry (preserving the photo, capture date, optional private GPS coordinates, location label, and notes) and increment `sighting_count` on `UserUnlocks` without overwriting prior sightings.

#### Scenario: Logging a second catch of an already-unlocked fish
- **WHEN** a user uploads and confirms a second Red Drum sighting with a new photo and note "Caught off Pine Island"
- **THEN** the backend returns `newly_unlocked: false`, increments `sighting_count` from 1 to 2, and preserves both the original and new sightings in the species timeline

### Requirement: Species detail view and full sighting timeline
The API SHALL expose `GET /regions/{region_id}/species/{scientific_name}` returning the combined cached global `Species` profile, regional `RegionSpecies` badges and notes, and the authenticated user's chronological sighting list (with signed photo URLs) only if the user has unlocked that species, rejecting locked lookups with HTTP 404 or 403 to preserve spoiler protection.

#### Scenario: Viewing an unlocked species detail page
- **WHEN** a user taps an unlocked species card in the dex
- **THEN** the UI displays the hero trophy photo, common and scientific name, size, weight, local habitat, blurb, Native/Invasive, Safety/Venomous, and Protected/Regulation badges, citations, and all of the user's timestamped sightings

#### Scenario: Requesting details for a species the user has not unlocked
- **WHEN** an authenticated user calls `GET /regions/swfl/species/centropomus-undecimalis` before unlocking Common Snook
- **THEN** the API refuses to disclose the species data and returns HTTP 403

### Requirement: Editing sightings, updating trophy photo, and deleting sightings
Users SHALL be able to edit a sighting's notes, date, or location label (`PATCH /sightings/{sighting_id}`), designate any of their sightings' photos as the species trophy image (`PUT /regions/{region_id}/unlocks/{scientific_name}/trophy`), and delete one of their own sightings (`DELETE /sightings/{sighting_id}`), with deleting the last remaining sighting for a species cleanly re-locking the user's `UserUnlocks` entry.

#### Scenario: Changing a species trophy photo to a newer sighting
- **WHEN** a user chooses "Set as Trophy Photo" on their second sighting of a species
- **THEN** `UserUnlocks.trophy_photo_key` updates to that sighting's photo and the Pokédex grid card displays the new trophy image

#### Scenario: Deleting a sighting decrements count and re-locks if last
- **WHEN** a user deletes their only sighting of an unlocked species
- **THEN** the sighting and its stored photo are removed, the user's `UserUnlocks` record is deleted, and the species returns to locked state for that user while keeping the global `Species` cache intact
