#!/usr/bin/env python3
"""Idempotent CLI seeder for Wildlife Dex regional catalog JSON files.

Validates a regional catalog JSON file against data/regions/schema.json, checks for
duplicate dex numbers and canonical scientific names, and upserts Regions and
RegionSpecies skeleton records in DynamoDB using UpdateItem without overwriting
enriched species metadata or user unlock progress.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import jsonschema

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SCHEMA_PATH = REPO_ROOT / "data" / "regions" / "schema.json"


class CatalogValidationError(ValueError):
    """Raised when a regional catalog JSON file fails schema or integrity checks."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        formatted = "\n".join(f"  - {err}" for err in errors)
        super().__init__(f"Catalog validation failed with {len(errors)} error(s):\n{formatted}")


def _to_decimal(value: Any) -> Any:
    """Recursively convert floats to Decimal for DynamoDB serialization."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_decimal(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_decimal(v) for v in value]
    return value


def load_json(path: Path) -> dict[str, Any]:
    """Load and parse a UTF-8 JSON object from disk."""
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise CatalogValidationError([f"Expected top-level JSON object in {path}"])
    return data


def validate_catalog(
    catalog: dict[str, Any],
    schema_path: Path = DEFAULT_SCHEMA_PATH,
) -> dict[str, Any]:
    """Validate a regional catalog against JSON Schema and domain uniqueness rules."""
    schema = load_json(schema_path)
    validator = jsonschema.Draft202012Validator(schema)

    errors: list[str] = []
    for err in sorted(validator.iter_errors(catalog), key=lambda e: list(e.absolute_path)):
        path_str = ".".join(str(p) for p in err.absolute_path) or "<root>"
        errors.append(f"Schema error at {path_str}: {err.message}")

    if errors:
        raise CatalogValidationError(errors)

    bounds = catalog["bounds"]
    if bounds["north"] <= bounds["south"]:
        errors.append(
            f"Invalid bounds: north ({bounds['north']}) must be greater than south ({bounds['south']})"
        )
    if bounds["east"] <= bounds["west"]:
        errors.append(
            f"Invalid bounds: east ({bounds['east']}) must be greater than west ({bounds['west']})"
        )
    if not (bounds["south"] <= catalog["center_lat"] <= bounds["north"]):
        errors.append(
            f"center_lat ({catalog['center_lat']}) must lie within south..north bounds"
        )
    if not (bounds["west"] <= catalog["center_lng"] <= bounds["east"]):
        errors.append(
            f"center_lng ({catalog['center_lng']}) must lie within west..east bounds"
        )

    seen_dex: dict[int, str] = {}
    seen_scientific: dict[str, int] = {}

    for sp in catalog["species"]:
        dex_num = sp["dex_number"]
        sci_slug = sp["scientific_name"]
        sci_display = sp["scientific_display_name"]
        common = sp["common_name"]

        if dex_num in seen_dex:
            errors.append(
                f"Duplicate dex_number #{dex_num}: '{sci_slug}' ({common}) conflicts with '{seen_dex[dex_num]}'"
            )
        else:
            seen_dex[dex_num] = sci_slug

        if sci_slug in seen_scientific:
            errors.append(
                f"Duplicate scientific_name '{sci_slug}': #{dex_num} ({common}) conflicts with #{seen_scientific[sci_slug]}"
            )
        else:
            seen_scientific[sci_slug] = dex_num

        expected_slug = sci_display.lower().replace(" ", "-")
        if expected_slug != sci_slug:
            errors.append(
                f"Slug mismatch for #{dex_num} ({common}): scientific_display_name '{sci_display}' "
                f"normalizes to '{expected_slug}', expected '{sci_slug}'"
            )

    if errors:
        raise CatalogValidationError(errors)

    return catalog


def seed_catalog_to_dynamodb(
    catalog: dict[str, Any],
    *,
    regions_table_name: str,
    region_species_table_name: str,
    dynamodb_resource: Any,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Upsert Regions and RegionSpecies skeletons without clobbering enriched fields."""
    timestamp = now_iso or datetime.now(timezone.utc).isoformat()
    regions_table = dynamodb_resource.Table(regions_table_name)
    region_species_table = dynamodb_resource.Table(region_species_table_name)

    region_id = catalog["region_id"]
    species_list = catalog["species"]

    regions_table.update_item(
        Key={"region_id": region_id},
        UpdateExpression=(
            "SET display_name = :display_name, "
            "center_lat = :center_lat, "
            "center_lng = :center_lng, "
            "default_zoom = :default_zoom, "
            "bounds = :bounds, "
            "is_active = :is_active, "
            "schema_version = :schema_version, "
            "seeded_species_count = :seeded_species_count, "
            "updated_at = :updated_at, "
            "created_at = if_not_exists(created_at, :updated_at)"
        ),
        ExpressionAttributeValues={
            ":display_name": catalog["display_name"],
            ":center_lat": _to_decimal(float(catalog["center_lat"])),
            ":center_lng": _to_decimal(float(catalog["center_lng"])),
            ":default_zoom": int(catalog["default_zoom"]),
            ":bounds": _to_decimal(catalog["bounds"]),
            ":is_active": bool(catalog["is_active"]),
            ":schema_version": catalog.get("schema_version", "1.0"),
            ":seeded_species_count": len(species_list),
            ":updated_at": timestamp,
        },
    )

    for sp in species_list:
        region_species_table.update_item(
            Key={
                "region_id": region_id,
                "scientific_name": sp["scientific_name"],
            },
            UpdateExpression=(
                "SET dex_number = :dex_number, "
                "common_name = :common_name, "
                "scientific_display_name = :scientific_display_name, "
                "category = :category, "
                "habitat_type = :habitat_type, "
                "native_status = :native_status, "
                "is_bonus = if_not_exists(is_bonus, :is_bonus_false), "
                "updated_at = :updated_at, "
                "created_at = if_not_exists(created_at, :updated_at)"
            ),
            ExpressionAttributeValues={
                ":dex_number": int(sp["dex_number"]),
                ":common_name": sp["common_name"],
                ":scientific_display_name": sp["scientific_display_name"],
                ":category": sp["category"],
                ":habitat_type": sp["habitat_type"],
                ":native_status": sp["native_status"],
                ":is_bonus_false": False,
                ":updated_at": timestamp,
            },
        )

    return {
        "region_id": region_id,
        "display_name": catalog["display_name"],
        "species_upserted": len(species_list),
        "regions_table": regions_table_name,
        "region_species_table": region_species_table_name,
    }


def resolve_table_names(
    *,
    project_name: str,
    env: str,
    regions_table: str | None = None,
    region_species_table: str | None = None,
) -> tuple[str, str]:
    """Resolve target DynamoDB table names from flags, env vars, or Terraform naming."""
    prefix = f"{project_name}-{env}"
    resolved_regions = (
        regions_table
        or os.getenv("REGIONS_TABLE")
        or f"{prefix}-regions"
    )
    resolved_region_species = (
        region_species_table
        or os.getenv("REGION_SPECIES_TABLE")
        or f"{prefix}-region-species"
    )
    return resolved_regions, resolved_region_species


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate and idempotently seed a regional wildlife catalog into DynamoDB.",
    )
    parser.add_argument(
        "catalog_path",
        type=Path,
        help="Path to the regional catalog JSON file (e.g., data/regions/swfl.json).",
    )
    parser.add_argument(
        "--schema",
        type=Path,
        default=DEFAULT_SCHEMA_PATH,
        help="Path to the JSON schema file (default: data/regions/schema.json).",
    )
    parser.add_argument(
        "--env",
        default=os.getenv("ENVIRONMENT", "prod"),
        help="Deployment environment used for default table names (default: prod).",
    )
    parser.add_argument(
        "--project-name",
        default=os.getenv("PROJECT_NAME", "wildlife-dex"),
        help="Project prefix used for default table names (default: wildlife-dex).",
    )
    parser.add_argument(
        "--aws-region",
        default=os.getenv("AWS_REGION", "us-east-1"),
        help="AWS region for DynamoDB (default: us-east-1).",
    )
    parser.add_argument(
        "--regions-table",
        default=None,
        help="Explicit DynamoDB Regions table name (overrides --project-name/--env).",
    )
    parser.add_argument(
        "--region-species-table",
        default=None,
        help="Explicit DynamoDB RegionSpecies table name (overrides --project-name/--env).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate the catalog and print summary without calling AWS or writing to DynamoDB.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    catalog_path: Path = args.catalog_path
    if not catalog_path.is_file():
        print(f"Error: Catalog file not found: {catalog_path}", file=sys.stderr)
        return 1

    try:
        catalog = load_json(catalog_path)
        validate_catalog(catalog, schema_path=args.schema)
    except (json.JSONDecodeError, CatalogValidationError) as exc:
        print(f"Validation failed: {exc}", file=sys.stderr)
        return 1

    regions_table, region_species_table = resolve_table_names(
        project_name=args.project_name,
        env=args.env,
        regions_table=args.regions_table,
        region_species_table=args.region_species_table,
    )

    categories = Counter(sp["category"] for sp in catalog["species"])
    habitats = Counter(sp["habitat_type"] for sp in catalog["species"])
    statuses = Counter(sp["native_status"] for sp in catalog["species"])

    print(
        f"Validated '{catalog['region_id']}' ({catalog['display_name']}): "
        f"{len(catalog['species'])} species"
    )
    print(f"  Categories: {dict(sorted(categories.items()))}")
    print(f"  Habitats:   {dict(sorted(habitats.items()))}")
    print(f"  Statuses:   {dict(sorted(statuses.items()))}")
    print(f"  Target tables: {regions_table}, {region_species_table}")

    if args.dry_run:
        print("Dry run complete — no DynamoDB writes performed.")
        return 0

    import boto3

    dynamodb = boto3.resource("dynamodb", region_name=args.aws_region)
    summary = seed_catalog_to_dynamodb(
        catalog,
        regions_table_name=regions_table,
        region_species_table_name=region_species_table,
        dynamodb_resource=dynamodb,
    )
    print(
        f"Seeded region '{summary['region_id']}' ({summary['species_upserted']} species upserted)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
