# Spec Delta

## MODIFIED Requirements

### Requirement: Editing sightings, updating trophy photo, and deleting sightings
Users SHALL be able to edit a sighting's notes, date, location label, and private map coordinates (`PATCH /sightings/{sighting_id}` — adding, moving, or clearing `lat`/`lng`), set any sighting photo as the species trophy image (`PUT /regions/{region_id}/unlocks/{scientific_name}/trophy`), and delete one of their own sightings (`DELETE /sightings/{sighting_id}`), with deleting the last sighting cleanly re-locking `UserUnlocks`.

#### Scenario: Adding or moving a private map pin on an existing sighting
- **WHEN** a user edits a previously logged sighting on the species detail page, sets coordinates via current location, tapping the bundled offline map, or manual latitude/longitude entry, and saves
- **THEN** the UI sends `lat` and `lng` to `PATCH /sightings/{sighting_id}`, updates the sighting timeline card to indicate a saved pin, and the sighting appears at the updated location on the private map

#### Scenario: Clearing a private map pin from an existing sighting
- **WHEN** a user edits a geo-tagged sighting, clicks "Clear Pin", and saves
- **THEN** the UI sends `lat: null` and `lng: null` to `PATCH /sightings/{sighting_id}` and the sighting is removed from the private map

#### Scenario: Changing a species trophy photo to a newer sighting
- **WHEN** a user chooses "Set as Trophy Photo" on their second sighting of a species
- **THEN** `UserUnlocks.trophy_photo_key` updates to that sighting's photo and the Pokédex grid card displays the new trophy image

#### Scenario: Deleting a sighting decrements count and re-locks if last
- **WHEN** a user deletes their only sighting of an unlocked species
- **THEN** the sighting and its stored photo are removed, the user's `UserUnlocks` record is deleted, and the species returns to locked state for that user while keeping the global `Species` cache intact
