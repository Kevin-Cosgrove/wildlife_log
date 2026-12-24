# regional-catalog Specification

## Purpose

Defines the multi-region wildlife catalog structure, the curated Southwest Florida starter catalog including established invasives, and the idempotent seeding workflow for adding or updating regions without disrupting cached species facts or user progress.

## Requirements

### Requirement: Versioned multi-region catalog file schema
Each regional wildlife catalog SHALL be defined in a schema-validated JSON file containing region metadata (identifier, display name, geographic center, bounding box, active flag) and an ordered list of species skeletons with unique `dex_number`, normalized canonical `scientific_name`, `common_name`, `category`, `habitat_type` (`land`, `water`, or `both`), and `native_status` (`native`, `invasive`, or `migratory`).

#### Scenario: Validating a well-formed region catalog file
- **WHEN** the catalog validator checks a region file with unique dex numbers, unique normalized scientific names, and valid category and habitat values
- **THEN** validation succeeds with zero errors

#### Scenario: Rejecting duplicate species or dex numbers
- **WHEN** a region file contains duplicate `dex_number` values or duplicate canonical `scientific_name` entries
- **THEN** validation fails and reports the exact conflicting entries before any database writes occur

### Requirement: Curated Southwest Florida seed catalog
The repository SHALL include a curated Southwest Florida catalog (`swfl`) containing between 120 and 150 recognizable Southwest Florida wildlife species spanning fish (inshore, offshore, and freshwater), reptiles and amphibians, mammals, birds, and notable marine and terrestrial invertebrates, explicitly including established Southwest Florida invasive species.

#### Scenario: Southwest Florida catalog covers fishing and relocation fauna
- **WHEN** the `swfl` seed catalog is validated
- **THEN** it contains between 120 and 150 unique species spanning all five wildlife categories (`fish`, `reptile_amphibian`, `mammal`, `bird`, `invertebrate`) and includes both native species and established invasives marked as `invasive`

### Requirement: Idempotent region seeding without clobbering enriched data
The seeding CLI SHALL upsert region metadata and regional catalog skeletons into storage while preserving any previously enriched regional descriptions, regulation notes, bonus discoveries, cached global species records, and user unlock records.

#### Scenario: Seeding Southwest Florida into an empty database
- **WHEN** an operator runs the seed CLI for `swfl`
- **THEN** the `swfl` region record and all curated `RegionSpecies` skeleton entries are created in storage without calling external AI services

#### Scenario: Re-running the seed CLI after species have been unlocked and enriched
- **WHEN** an operator re-runs the seed CLI after updating a region file
- **THEN** newly added catalog entries are inserted, existing skeleton metadata is updated, and existing cached species facts, regional enrichments, and user unlock records remain intact

### Requirement: Multi-region catalog extensibility
Adding a new geographic region SHALL require only creating a new valid region JSON file and running the region seed CLI, without modifying application code or duplicating global species cache entries.

#### Scenario: Seeding a second region sharing species with Southwest Florida
- **WHEN** a second region catalog (for example `everglades` or `texas-gulf`) containing species also present in `swfl` is seeded
- **THEN** both regions appear in the regions list, each maintains its own regional dex numbering and native/invasive status, and both reference the same canonical `scientific_name` key in the global species cache
