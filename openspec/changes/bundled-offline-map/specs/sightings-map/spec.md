# Spec Delta

## MODIFIED Requirements

### Requirement: Regional interactive map centered on active region
The Map view SHALL render an interactive pan-and-zoom map centered on the active region's default viewport using geographic base data bundled with the app, without runtime third-party tile requests, API keys, authentication, payment, or separate tile hosting. It SHALL distinguish land, coastal water, and major landmarks, display category-distinguished pins, and cluster dense nearby pins cleanly at zoomed-out levels.

#### Scenario: Opening the Map view with logged Southwest Florida sightings
- **WHEN** an authenticated user navigates to the Map tab with Southwest Florida active and three geo-tagged sightings
- **THEN** the map loads centered on Southwest Florida displaying the bundled regional land, coastline, and water geometry with markers corresponding to those three sighting coordinates and zero network requests to external map tile hosts

#### Scenario: Viewing the map offline after the app is cached
- **WHEN** a user opens the cached Map view without connectivity to any external tile server
- **THEN** the regional base map geometry still renders cleanly with pan and zoom controls available

#### Scenario: Opening the Map view with zero geo-tagged sightings
- **WHEN** a user has no sightings containing GPS coordinates in the active region
- **THEN** the map still renders centered on the active region with its bundled regional base geometry and displays a clear non-blocking prompt explaining that photos with GPS data appear as pins here

#### Scenario: Active region without bundled regional geometry
- **WHEN** an authenticated user switches to an active region that does not yet have a bundled coastline geometry dataset
- **THEN** the map still renders without external tile requests using a fallback coastal grid and the region's bounding outline centered on the region viewport
