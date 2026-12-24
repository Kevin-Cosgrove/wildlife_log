# Proposal

## Why

The Pokédex experience depends on having a curated, mysterious list of locked wildlife entries ready to discover from day one—while still being cleanly structured to expand beyond Southwest Florida into any future region. Because the user does not have a pre-existing Southwest Florida species dataset, we need to generate a curated ~120–150 species Southwest Florida catalog skeleton, build a repeatable multi-region seeding tool, expose the authenticated regional Pokédex read API, and deliver the Coastal Field-Dex grid UI.

## What Changes

- Create a versioned, schema-validated regional catalog data format under `data/regions/` and author the curated Southwest Florida catalog (`data/regions/swfl.json`) covering ~120–150 iconic SWFL species across fish, reptiles/amphibians, mammals, birds, and notable marine/invertebrates (including established SWFL invasives such as Green Iguana, Burmese Python, Cane Toad, Nile Monitor, Wild Boar, and Lionfish).
- Build an idempotent Python CLI seeder (`scripts/seed_region.py`) that validates a region JSON file and upserts `Regions` and `RegionSpecies` skeleton records into DynamoDB without overwriting previously enriched species facts or user progress.
- Implement authenticated Python Lambda endpoints:
  - `GET /regions` — list active regions and their metadata (defaulting to Southwest Florida).
  - `GET /regions/{region_id}/dex` — return the regional catalog merged with the signed-in user's unlock status, withholding locked species names, photos, and encyclopedic details while returning entry number, category, and land/water habitat badge.
- Build the Coastal Field-Dex Pokédex grid view in the React PWA with:
  - Locked cards displaying only `#014 ???` plus category and habitat (`Land` / `Water` / `Land & Water`) badges.
  - Unlocked cards displaying the user's trophy photo, common name, dex number, native/invasive badge, and sighting count.
  - Region selector (ready for future regions), category and habitat filters, search (restricted to unlocked entries so locked animals are never spoiled), and completion progress rings by overall dex and habitat/category.

## Capabilities

### New Capabilities
- `regional-catalog`: Versioned multi-region wildlife catalog schema, curated Southwest Florida seed dataset (~120–150 species including established invasives), and idempotent region seeding workflow.
- `pokedex-grid`: Authenticated regional Pokédex API and Coastal Field-Dex UI displaying locked mystery slots, unlocked trophy cards, habitat/category filters, spoiler-safe search, and completion progress tracking.

### Modified Capabilities
<!-- None — builds cleanly on top of aws-foundation-and-auth without changing auth or base infra requirements. -->

## Impact

- Adds `data/regions/swfl.json` and `data/regions/schema.json`.
- Adds `scripts/seed_region.py` and catalog validation tests.
- Adds Python Lambda handlers `backend/handlers/regions.py` and `backend/handlers/dex.py` plus API Gateway routes in `infra/main/api.tf`.
- Adds React views/components under `frontend/src/features/dex/` (region selector, completion rings, habitat/category filter bar, locked & unlocked Pokédex cards).
- Depends on `aws-foundation-and-auth` (DynamoDB tables, API Gateway + Cognito JWT authorizer, PWA shell).
