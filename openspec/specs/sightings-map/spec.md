# sightings-map Specification

## Purpose

Defines the user-private geographic sightings API and interactive regional map interface so users can explore where they logged wildlife across their active region without ever exposing GPS coordinates to other users.

## Requirements

### Requirement: Strictly user-scoped geo-sightings endpoint
The API SHALL expose `GET /regions/{region_id}/sightings/map` returning only geo-tagged sightings (`lat` and `lng` present) belonging to the authenticated `user_id` for the requested `region_id`, enriched with species `common_name`, `category`, `habitat_type`, `dex_number`, `observed_at`, `location_label`, `notes`, and a short-lived signed thumbnail URL.

#### Scenario: Fetching personal geo-tagged sightings for Southwest Florida
- **WHEN** User A calls `GET /regions/swfl/sightings/map` while both User A and User B have logged geo-tagged sightings in `swfl`
- **THEN** the API returns HTTP 200 containing exclusively User A's sightings with coordinates and omits both User B's sightings and sightings lacking coordinates

### Requirement: Regional interactive map centered on active region
The Map view SHALL render an interactive pan-and-zoom map centered on the active region's default geographic center and zoom level (for example Southwest Florida), displaying category-distinguished pins for all returned sightings and clustering dense nearby pins cleanly at zoomed-out levels.

#### Scenario: Opening the Map view with logged Southwest Florida sightings
- **WHEN** an authenticated user navigates to the Map tab with Southwest Florida active and three geo-tagged sightings
- **THEN** the map loads centered on Southwest Florida and displays markers corresponding to those three sighting coordinates

#### Scenario: Opening the Map view with zero geo-tagged sightings
- **WHEN** a user has no sightings containing GPS coordinates in the active region
- **THEN** the map still renders centered on the active region and displays a clear non-blocking prompt explaining that photos with GPS data appear as pins here

### Requirement: Map filtering by habitat, category, and unlocked species
The Map view SHALL allow users to filter visible map pins by habitat (`All`, `Land`, `Water`), wildlife category (`Fish`, `Reptiles & Amphibians`, `Mammals`, `Birds`, `Invertebrates`), and specific unlocked species without issuing extra backend queries when switching filters.

#### Scenario: Filtering map pins to Water Fish sightings
- **WHEN** the user selects category `Fish` on the Map view
- **THEN** only pins belonging to fish sightings remain visible on the map and the pin count indicator updates to reflect the filtered subset

### Requirement: Sighting pin detail card with direct species navigation
Selecting a map pin SHALL display a mobile-friendly detail card containing the sighting thumbnail photo, species common name, dex number, observation date, location label, user notes, and a navigation link directly to that species' Pokédex detail view.

#### Scenario: Tapping a sighting pin on mobile
- **WHEN** a user taps a sighting marker on the map
- **THEN** a detail sheet or popup displays the sighting's thumbnail, species name, date, location label, notes, and a "View Species" action that navigates to `/regions/{region_id}/species/{scientific_name}`
