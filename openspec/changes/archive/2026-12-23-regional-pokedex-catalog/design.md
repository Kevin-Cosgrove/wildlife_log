# Design

## Context

See `proposal.md` for motivation and scope, and `specs/{regional-catalog,pokedex-grid}/spec.md` for behavioral requirements.

This change builds directly on the `regions`, `region-species`, `species`, and `user-unlocks` DynamoDB tables, Cognito JWT API Gateway, and Coastal Field-Dex PWA shell provisioned by `aws-foundation-and-auth`.

## Goals / Non-Goals

**Goals:**
- Author a realistic, accurate, fishing- and relocation-relevant Southwest Florida catalog (~130 species) with verified binomial scientific names and normalized canonical slugs.
- Guarantee server-side spoiler protection: locked entries never leak `scientific_name` or `common_name` over the wire.
- Keep dex loading fast (< 300ms warm Lambda) using indexed DynamoDB queries rather than table scans.
- Make adding a future region a purely data-driven operation (`data/regions/<region_id>.json` + `scripts/seed_region.py`).

**Non-Goals:**
- Populating detailed size, weight, habitat blurbs, or regulation notes during seeding (deferred to lazy grounded AI enrichment in `ai-identification-and-sightings`).
- Uploading photos, unlocking entries, or viewing full sighting history (covered in `ai-identification-and-sightings`).

## Decisions

### 1. Canonical Species Slug & Taxonomy Normalization
- **Decision**: Normalize every species key as lowercase hyphenated binomial scientific name (`^[a-z]+-[a-z]+(?:-[a-z]+)?$`, e.g., `centropomus-undecimalis` for Common Snook, `alligator-mississippiensis` for American Alligator, `iguana-iguana` for Green Iguana). Store human-formatted `scientific_display_name` (e.g., `Centropomus undecimalis`) as an attribute.
- **Rationale**: Common names vary widely across anglers and regions ("Redfish" vs. "Red Drum", "Cobia" vs. "Ling"). Canonical scientific slugs prevent duplicate entries across regions and give the AI pipeline an unambiguous lookup key.
- **Alternatives Considered**:
  - *Auto-increment numeric species ID*: Breaks cross-region deduplication and complicates AI matching.
  - *Common-name slug*: Prone to regional synonyms and duplicates.

### 2. Curated SWFL Catalog Composition (~130 Species)
- **Decision**: Organize `data/regions/swfl.json` with deterministic dex numbers grouped naturally by category so browsing the locked grid feels like a classic Pokédex:
  - `#001–#045`: **Fish** (inshore gamefish like Snook, Red Drum, Spotted Seatrout, Tarpon, Sheepshead, Mangrove Snapper; offshore Gulf species like Gag Grouper, Red Grouper, Goliath Grouper, Mahi-Mahi, King Mackerel, Cobia, Blacktip Shark; freshwater/invasive fish like Largemouth Bass, Florida Gar, Peacock Bass, Mayan Cichlid, Lionfish).
  - `#046–#075`: **Reptiles & Amphibians** (American Alligator, American Crocodile, Gopher Tortoise, Green Sea Turtle, Eastern Diamondback Rattlesnake, Florida Cottonmouth, Eastern Indigo Snake, Black Racer, Green Iguana, Burmese Python, Nile Monitor, Black & White Tegu, Cane Toad, Cuban Treefrog, Softshell Turtle, etc.).
  - `#076–#095`: **Mammals** (West Indian Manatee, Common Bottlenose Dolphin, Florida Panther, Bobcat, Florida Black Bear, Nine-banded Armadillo, Raccoon, Virginia Opossum, River Otter, Marsh Rabbit, Wild Boar, Coyote, White-tailed Deer, Gray Fox, etc.).
  - `#096–#120`: **Birds** (Roseate Spoonbill, Great Blue Heron, Great Egret, Osprey, Bald Eagle, Brown Pelican, Wood Stork, Anhinga, Burrowing Owl, Sandhill Crane, White Ibis, Black Skimmer, Royal Tern, Magnificent Frigatebird, Swallow-tailed Kite, etc.).
  - `#121–#135`: **Invertebrates** (Blue Crab, Florida Stone Crab, Horseshoe Crab, Caribbean Spiny Lobster, Florida Fighting Conch, Lightning Whelk, Atlantic Ghost Crab, Monarch Butterfly, Zebra Longwing, Golden Silk Orb-weaver, etc.).
- **Alternatives Considered**:
  - *Pulling raw GBIF/iNaturalist occurrence dumps*: Produces thousands of obscure beetles/plankton and breaks the curated Pokédex feel.

### 3. Server-Side Spoiler Stripping on `GET /regions/{region_id}/dex`
- **Decision**: The `dex` Lambda performs two fast DynamoDB queries in parallel:
  1. `region-species` GSI `by-dex-number` where `region_id = :rid` (returns entries ordered by `dex_number`).
  2. `user-unlocks` where `user_region_key = :uid#rid`.
  Then it merges in memory:
  - For any entry NOT in `user-unlocks`, it strips all identifying fields and emits only `{ dex_number, locked: true, category, habitat_type, is_bonus: false }`. (Bonus entries created by other users in the region are excluded from a user's locked list so bonus discoveries remain personal surprises until unlocked!)
  - For unlocked entries, it emits full summary fields plus a presigned S3 GET URL (15-minute expiry) for `trophy_photo_key` if present.
- **Alternatives Considered**:
  - *Sending full list to frontend and hiding in React*: Leaks all species names in DevTools Network tab and breaks spoiler-free guarantee.

### 4. Idempotent Seeder (`scripts/seed_region.py`)
- **Decision**: Use DynamoDB `UpdateItem` (not `PutItem`) for `RegionSpecies` records, updating only skeleton fields (`dex_number`, `common_name`, `scientific_display_name`, `category`, `habitat_type`, `native_status`, `is_bonus = if_not_exists(is_bonus, :false)`) while leaving `regional_habitat`, `regulation_note`, and `region_enriched_at` untouched if already populated. Validate the JSON against `data/regions/schema.json` before issuing any AWS calls, with a `--dry-run` flag.

## Risks / Trade-offs

- **[Risk] Scientific name typos in the hand-curated SWFL JSON** → Add automated validation tests checking slug format, uniqueness, category/habitat enums, and binomial casing, and review every species binomial carefully during authoring.
- **[Risk] Presigning 100+ trophy photos on every dex load** → S3 presigned URL generation is pure local HMAC signing (no AWS network call, < 0.1ms per URL), so signing even 150 URLs takes < 15ms total.
- **[Risk] Bonus entries from User A appearing as locked slots for User B** → Exclude `is_bonus = true` entries from a user's dex response unless that user has unlocked them in `user-unlocks`; render user-unlocked bonus entries in a dedicated "Bonus Discoveries" section or sequentially after seeded dex numbers.

## Migration Plan

1. Validate `data/regions/swfl.json` locally via `pytest` and `scripts/seed_region.py --dry-run`.
2. Deploy backend `regions` and `dex` Lambdas + API routes via `scripts/deploy.sh`.
3. Run `python scripts/seed_region.py data/regions/swfl.json --env prod` to populate `Regions` and `RegionSpecies`.
4. Verify `GET /regions` and `GET /regions/swfl/dex` return 130+ locked slots with zero leaked species names, and verify the Coastal Field-Dex grid renders and filters smoothly on mobile.
