# pokedex-grid Specification

## Purpose

Defines the authenticated regional Pokédex read endpoints and Coastal Field-Dex grid interface that keeps undiscovered wildlife mysterious while displaying unlocked trophy entries, habitat/category filters, spoiler-safe search, and completion progress.

## Requirements

### Requirement: Regions listing endpoint and region selection
The API SHALL expose an authenticated `GET /regions` endpoint returning all active regions, and the frontend SHALL default to `swfl` while allowing users to switch regions when multiple active regions exist.

#### Scenario: Fetching active regions
- **WHEN** an authenticated user requests `GET /regions`
- **THEN** the API returns HTTP 200 with active region metadata including `region_id`, `display_name`, and map viewport defaults

### Requirement: Spoiler-free locked Pokédex entries in API and UI
For every species in a region that the signed-in user has not yet unlocked, the `GET /regions/{region_id}/dex` API response and grid UI SHALL withhold the species common name, scientific name, image, and encyclopedic details, exposing only `dex_number`, `locked: true`, `category`, and `habitat_type` (`land`, `water`, or `both`).

#### Scenario: Viewing locked slots in the Southwest Florida dex
- **WHEN** an authenticated user with zero unlocks loads `GET /regions/swfl/dex`
- **THEN** every seeded entry returns `locked: true`, its `dex_number`, `category`, and `habitat_type`, and omits `common_name`, `scientific_name`, photos, and species descriptions, and the UI renders `#NNN ???` with only the category and habitat badges

#### Scenario: Inspecting network payload cannot spoil locked animals
- **WHEN** a client inspects the HTTP response of `GET /regions/swfl/dex` for locked entries
- **THEN** neither common names nor scientific names of locked species appear anywhere in the payload

### Requirement: Unlocked Pokédex cards display user trophy photo and summary
For every species the signed-in user has unlocked in the active region, the dex API and grid UI SHALL return and display `dex_number`, `common_name`, `scientific_display_name`, `category`, `habitat_type`, `native_status`, `sighting_count`, `is_bonus`, and a short-lived signed URL for the user's trophy photo.

#### Scenario: Viewing unlocked species alongside locked entries
- **WHEN** an authenticated user who has unlocked one species loads the regional dex
- **THEN** that entry renders as an unlocked card with the user's trophy photo, common name, native/invasive badge, and sighting count, while remaining entries stay locked

### Requirement: Category, habitat, and lock-status filtering with spoiler-safe search
The Pokédex grid UI SHALL allow users to filter entries by habitat (`All`, `Land`, `Water`), wildlife category (`Fish`, `Reptiles & Amphibians`, `Mammals`, `Birds`, `Invertebrates`), and status (`All`, `Unlocked`, `Locked`), and search by name across unlocked entries only.

#### Scenario: Filtering to Water and Fish entries
- **WHEN** the user selects habitat `Water` and category `Fish`
- **THEN** the grid displays both locked and unlocked entries matching `fish` in water habitats (including `both`), ordered by `dex_number`

#### Scenario: Searching does not reveal locked species
- **WHEN** the user types a species name such as "Snook" into the search box while Common Snook is still locked
- **THEN** zero locked entries match the query so undiscovered animals are never revealed by search

### Requirement: Completion progress tracking
The Pokédex header SHALL display overall regional completion progress (unlocked count versus total seeded count, plus count of any bonus discoveries) and category/habitat completion indicators.

#### Scenario: Tracking progress across habitats
- **WHEN** the user views the Southwest Florida Pokédex
- **THEN** the header renders high-contrast progress rings/counters showing total unlocked entries and breakdowns across Land and Water wildlife
