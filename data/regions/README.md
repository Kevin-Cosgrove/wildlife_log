# Regional Wildlife Catalogs

This directory holds versioned, schema-validated regional wildlife catalog seed files (`<region_id>.json`) and their JSON Schema (`schema.json`). Adding a new geographic region to Wildlife Dex requires only authoring a new catalog JSON file here and running the idempotent seeder CLI—no application code changes are required.

## File Structure

- `schema.json` — JSON Schema (Draft 2020-12) defining required region metadata and species skeleton fields.
- `swfl.json` — Curated Southwest Florida starter catalog (135 species across fish, reptiles & amphibians, mammals, birds, and invertebrates, including established SWFL invasives).

## Authoring a New Region

1. Create a new file `data/regions/<region_id>.json` using a lowercase URL-safe `region_id` (e.g., `texas-gulf`, `everglades`, `keys`).
2. Populate the region metadata:
   - `schema_version`: `"1.0"`
   - `region_id`: lowercase slug (`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
   - `display_name`: human-readable region title
   - `center_lat`, `center_lng`, `default_zoom`: default map viewport center and zoom level (`1`–`20`)
   - `bounds`: `{ "north", "south", "east", "west" }` enclosing the region (`north > south`, `east > west`)
   - `is_active`: `true` to expose in `GET /regions` and the frontend region selector
3. Add the ordered `species` list. Each entry requires:
   - `dex_number`: unique positive integer within the region
   - `scientific_name`: unique lowercase hyphenated canonical binomial or trinomial (`^[a-z]+-[a-z]+(?:-[a-z]+)?$`, e.g., `centropomus-undecimalis`)
   - `scientific_display_name`: properly capitalized display name matching the slug (e.g., `Centropomus undecimalis`)
   - `common_name`: recognizable common name
   - `category`: one of `fish`, `reptile_amphibian`, `mammal`, `bird`, `invertebrate`
   - `habitat_type`: one of `land`, `water`, `both`
   - `native_status`: one of `native`, `invasive`, `migratory`

> **Shared Species Across Regions:** Use the same canonical `scientific_name` slug across regions. Global cached species facts in the `species` table are keyed by `scientific_name`, so species shared between regions (for example Common Snook in both `swfl` and `texas-gulf`) automatically reuse the same cached enrichment while keeping independent regional dex numbers and native/invasive statuses.

## Validating and Seeding

Always dry-run first to validate schema compliance, bounds, slug normalization, and uniqueness before touching DynamoDB:

```bash
uv run --project backend python scripts/seed_region.py data/regions/swfl.json --dry-run
```

Seed into DynamoDB (defaults to `wildlife-dex-prod-regions` and `wildlife-dex-prod-region-species` in `us-east-1`):

```bash
uv run --project backend python scripts/seed_region.py data/regions/swfl.json --env prod --aws-region us-east-1
```

Optional overrides:

- `--project-name <slug>` — override the resource prefix (default: `wildlife-dex`)
- `--regions-table <name>` — explicitly specify the `Regions` table name
- `--region-species-table <name>` — explicitly specify the `RegionSpecies` table name

## Idempotency & Data Safety

`scripts/seed_region.py` uses DynamoDB `UpdateItem` to upsert only catalog skeleton fields. Re-running the seeder after adding or updating species in a region file will **never** overwrite:

- Regional enrichments (`regional_habitat`, `regulation_note`, `region_enriched_at`)
- Cached global species facts (`Species` table)
- User unlock records (`UserUnlocks` table) or personal bonus discoveries (`is_bonus = true`)
