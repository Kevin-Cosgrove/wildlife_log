# Tasks

## 1. Multi-Region Catalog Schema and Curated Southwest Florida Dataset

- [x] 1.1 Create `data/regions/schema.json` defining region metadata (`region_id`, `display_name`, `center_lat`, `center_lng`, `default_zoom`, `bounds`, `is_active`) and species skeleton fields (`dex_number`, `scientific_name`, `scientific_display_name`, `common_name`, `category`, `habitat_type`, `native_status`), and verify JSON schema syntax is valid via Python `jsonschema` check
- [x] 1.2 Author `data/regions/swfl.json` with 120–150 curated Southwest Florida species spanning `fish`, `reptile_amphibian`, `mammal`, `bird`, and `invertebrate` (including established invasives like Green Iguana, Burmese Python, Cane Toad, Nile Monitor, Wild Boar, Mayan Cichlid, and Lionfish), and verify automated tests confirm count bounds, unique dex numbers, unique normalized scientific slugs, and valid enums
- [x] 1.3 Document how to author and seed new regions in `data/regions/README.md`, and verify the documented CLI invocation matches `scripts/seed_region.py`

## 2. Idempotent Region Seeding CLI

- [x] 2.1 Implement `scripts/seed_region.py` with schema validation, duplicate detection, `--dry-run`, and DynamoDB `UpdateItem` upserts for `Regions` and `RegionSpecies` that preserve any existing enriched fields (`regional_habitat`, `regulation_note`, `region_enriched_at`) and user unlock data, and verify `pytest` tests using moto/mocked DynamoDB confirm idempotency and non-clobbering behavior

## 3. Regions and Regional Pokédex Read API

- [x] 3.1 Implement `GET /regions` Lambda handler (`backend/handlers/regions.py`) returning active regions ordered cleanly with `swfl` available, and verify unit tests cover empty and multi-region responses
- [x] 3.2 Implement `GET /regions/{region_id}/dex` Lambda handler (`backend/handlers/dex.py`) querying `region-species` (`by-dex-number` GSI) and `user-unlocks`, strictly stripping identifying fields on locked entries, excluding other users' unowned bonus entries, presigning trophy photo URLs on unlocked entries, and returning completion summary counts, and verify `pytest` tests confirm zero locked-species name leakage and accurate unlock merging
- [x] 3.3 Wire `GET /regions` and `GET /regions/{region_id}/dex` into `infra/main/api.tf` with least-privilege DynamoDB read and S3 read IAM policies, and verify `terraform validate` passes

## 4. Coastal Field-Dex Pokédex Grid UI

- [x] 4.1 Implement typed API hooks (`useRegions`, `useRegionalDex`) and region selector state (defaulting to `swfl`) in `frontend/src/features/dex/`, and verify unit tests confirm state loading, error handling, and region switching
- [x] 4.2 Build locked and unlocked Pokédex grid cards (`LockedDexCard` showing `#NNN ???` + category/habitat badges only; `UnlockedDexCard` showing trophy photo, common name, dex #, native/invasive badge, bonus badge, and sighting count), and verify component tests confirm locked cards never render species names or silhouettes
- [x] 4.3 Build the Coastal Field-Dex header with completion progress rings (overall, Land, Water, and bonus count) plus habitat (`All`/`Land`/`Water`), category, lock-status filters, and spoiler-safe search over unlocked entries, and verify component tests confirm filtering and that searching a locked species returns zero matches

## 5. End-to-End Integration Check

- [x] 5.1 Run `scripts/seed_region.py data/regions/swfl.json --dry-run`, backend `pytest`, `terraform validate`, and frontend `npm test && npm run build`, verifying all validations pass cleanly
