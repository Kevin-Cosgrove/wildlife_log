"""Validation tests for regional catalog schema and Southwest Florida seed data."""

from __future__ import annotations

import json
import re
from pathlib import Path

import jsonschema

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = REPO_ROOT / "data" / "regions" / "schema.json"
SWFL_PATH = REPO_ROOT / "data" / "regions" / "swfl.json"

SCIENTIFIC_SLUG_RE = re.compile(r"^[a-z]+-[a-z]+(?:-[a-z]+)?$")
VALID_CATEGORIES = {"fish", "reptile_amphibian", "mammal", "bird", "invertebrate"}
VALID_HABITATS = {"land", "water", "both"}
VALID_NATIVE_STATUSES = {"native", "invasive", "migratory"}


def test_region_catalog_schema_is_valid() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    jsonschema.Draft202012Validator.check_schema(schema)


def test_swfl_catalog_conforms_to_schema_and_domain_invariants() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    catalog = json.loads(SWFL_PATH.read_text(encoding="utf-8"))

    jsonschema.validate(instance=catalog, schema=schema)

    assert catalog["region_id"] == "swfl"
    assert catalog["is_active"] is True
    bounds = catalog["bounds"]
    assert bounds["north"] > bounds["south"]
    assert bounds["east"] > bounds["west"]
    assert bounds["south"] <= catalog["center_lat"] <= bounds["north"]
    assert bounds["west"] <= catalog["center_lng"] <= bounds["east"]

    species = catalog["species"]
    assert 120 <= len(species) <= 150

    dex_numbers = [item["dex_number"] for item in species]
    assert len(dex_numbers) == len(set(dex_numbers)), "Duplicate dex_number detected"
    assert dex_numbers == sorted(dex_numbers), "Species should be ordered by dex_number"

    scientific_names = [item["scientific_name"] for item in species]
    assert len(scientific_names) == len(set(scientific_names)), "Duplicate scientific_name detected"

    categories_present: set[str] = set()
    invasives: set[str] = set()
    for item in species:
        slug = item["scientific_name"]
        display = item["scientific_display_name"]
        assert SCIENTIFIC_SLUG_RE.match(slug), f"Invalid slug: {slug}"
        assert display.lower().replace(" ", "-") == slug, (
            f"scientific_display_name '{display}' does not normalize to '{slug}'"
        )
        assert item["category"] in VALID_CATEGORIES
        assert item["habitat_type"] in VALID_HABITATS
        assert item["native_status"] in VALID_NATIVE_STATUSES
        categories_present.add(item["category"])
        if item["native_status"] == "invasive":
            invasives.add(slug)

    assert categories_present == VALID_CATEGORIES

    required_invasives = {
        "iguana-iguana",
        "python-bivittatus",
        "rhinella-marina",
        "varanus-niloticus",
        "sus-scrofa",
        "mayaheros-urophthalmus",
        "pterois-volitans",
    }
    assert required_invasives.issubset(invasives)
