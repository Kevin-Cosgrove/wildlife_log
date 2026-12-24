# species-enrichment-cache Specification

## Purpose

Defines lazy, cache-first species knowledge enrichment using web-grounded AI search so each wildlife species' global facts and region-specific ecological notes are fetched once and reused across all sightings, users, and regions.

## Requirements

### Requirement: Global species cache lookup by canonical scientific name
Before invoking web-grounded AI enrichment, the backend SHALL look up the confirmed species in the global `Species` table using its normalized canonical `scientific_name` slug and return the cached record immediately on a cache hit without calling the external AI service.

#### Scenario: Confirming a species that is already cached globally
- **WHEN** a user confirms a Common Snook (`centropomus-undecimalis`) whose global profile already exists in `Species` and regional notes already exist in `RegionSpecies`
- **THEN** the backend reuses the cached records and invokes zero grounded web search calls

### Requirement: Grounded web enrichment on global cache miss
When a confirmed species does not yet exist in the global `Species` cache, the backend SHALL invoke a web-grounded AI query to fetch and persist structured global facts: `common_name`, `scientific_display_name`, `size_summary` (length and/or height appropriate to the taxon), `weight_summary`, concise `blurb`, `safety_note` (including venomous or handling hazard warnings when applicable), `is_venomous_or_hazardous`, and grounding source citations.

#### Scenario: First-ever unlock of a species triggers grounded enrichment
- **WHEN** any user confirms a valid species not yet present in the global `Species` table
- **THEN** the backend fetches web-grounded species information, validates all required fields against a structured schema, persists the record to `Species`, and returns the populated profile

### Requirement: Region-specific metadata cached separately per region
For each `(region_id, scientific_name)` pair missing regional enrichment (`region_enriched_at`), the backend SHALL enrich and cache region-specific attributes in `RegionSpecies`—including `native_status` (`native`, `invasive`, or `migratory`), `regional_habitat` ("where it can be found" in that region), and `regulation_note` (protected species or fishing/relocation regulatory context)—without modifying the global `Species` record.

#### Scenario: Same species unlocked in a second region later
- **WHEN** a species already cached in `Species` (from Southwest Florida) is unlocked in a newly added region
- **THEN** the global `Species` record is reused directly while only the new region's `native_status`, `regional_habitat`, and `regulation_note` are fetched and cached in `RegionSpecies`

### Requirement: Graceful fallback and retry safety on enrichment failures
If the grounded enrichment call fails transiently or returns incomplete structured data, the backend SHALL NOT store corrupt or partial records in the permanent `Species` cache and SHALL surface a clear retryable error to the client.

#### Scenario: External grounding API times out during confirmation
- **WHEN** the web-grounded enrichment call fails or times out on a cache miss
- **THEN** no partial species record is written to the cache, the temporary uploaded photo remains available for retry, and the API returns HTTP 503 with a retryable error message
