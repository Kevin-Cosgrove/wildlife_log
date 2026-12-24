"""Unit and moto DynamoDB integration tests for scripts/seed_region.py."""

from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.seed_region import (  # noqa: E402
    CatalogValidationError,
    main as seed_main,
    seed_catalog_to_dynamodb,
    validate_catalog,
)


def _sample_catalog(region_id: str = "swfl", display_name: str = "Southwest Florida") -> dict:
    return {
        "schema_version": "1.0",
        "region_id": region_id,
        "display_name": display_name,
        "center_lat": 26.5629,
        "center_lng": -81.9495,
        "default_zoom": 9,
        "bounds": {
            "north": 27.65,
            "south": 25.45,
            "east": -80.85,
            "west": -82.85,
        },
        "is_active": True,
        "species": [
            {
                "dex_number": 1,
                "scientific_name": "centropomus-undecimalis",
                "scientific_display_name": "Centropomus undecimalis",
                "common_name": "Common Snook",
                "category": "fish",
                "habitat_type": "water",
                "native_status": "native",
            },
            {
                "dex_number": 2,
                "scientific_name": "iguana-iguana",
                "scientific_display_name": "Iguana iguana",
                "common_name": "Green Iguana",
                "category": "reptile_amphibian",
                "habitat_type": "both",
                "native_status": "invasive",
            },
        ],
    }


def _create_tables(dynamodb: boto3.resources.base.ServiceResource) -> None:
    dynamodb.create_table(
        TableName="wildlife-dex-test-regions",
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    dynamodb.create_table(
        TableName="wildlife-dex-test-region-species",
        KeySchema=[
            {"AttributeName": "region_id", "KeyType": "HASH"},
            {"AttributeName": "scientific_name", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "region_id", "AttributeType": "S"},
            {"AttributeName": "scientific_name", "AttributeType": "S"},
            {"AttributeName": "dex_number", "AttributeType": "N"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "by-dex-number",
                "KeySchema": [
                    {"AttributeName": "region_id", "KeyType": "HASH"},
                    {"AttributeName": "dex_number", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    dynamodb.create_table(
        TableName="wildlife-dex-test-user-unlocks",
        KeySchema=[
            {"AttributeName": "user_region_key", "KeyType": "HASH"},
            {"AttributeName": "scientific_name", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "user_region_key", "AttributeType": "S"},
            {"AttributeName": "scientific_name", "AttributeType": "S"},
        ],
        BillingMode="PAY_PER_REQUEST",
    )


def test_validate_catalog_rejects_duplicate_dex_number() -> None:
    cat = _sample_catalog()
    cat["species"][1]["dex_number"] = 1

    with pytest.raises(CatalogValidationError) as exc_info:
        validate_catalog(cat)

    assert "Duplicate dex_number #1" in str(exc_info.value)


def test_validate_catalog_rejects_duplicate_scientific_name() -> None:
    cat = _sample_catalog()
    cat["species"][1]["scientific_name"] = "centropomus-undecimalis"
    cat["species"][1]["scientific_display_name"] = "Centropomus undecimalis"

    with pytest.raises(CatalogValidationError) as exc_info:
        validate_catalog(cat)

    assert "Duplicate scientific_name 'centropomus-undecimalis'" in str(exc_info.value)


def test_validate_catalog_rejects_slug_mismatch() -> None:
    cat = _sample_catalog()
    cat["species"][0]["scientific_display_name"] = "Sciaenops ocellatus"

    with pytest.raises(CatalogValidationError) as exc_info:
        validate_catalog(cat)

    assert "Slug mismatch" in str(exc_info.value)


def test_cli_dry_run_validates_swfl_without_aws(capsys: pytest.CaptureFixture[str]) -> None:
    swfl_path = REPO_ROOT / "data" / "regions" / "swfl.json"
    exit_code = seed_main([str(swfl_path), "--dry-run"])

    assert exit_code == 0
    captured = capsys.readouterr()
    assert "Validated 'swfl' (Southwest Florida)" in captured.out
    assert "Dry run complete" in captured.out


def test_cli_fails_before_writes_on_invalid_file(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    bad_file = tmp_path / "bad.json"
    bad_cat = _sample_catalog()
    bad_cat["species"][1]["dex_number"] = 1
    bad_file.write_text(json.dumps(bad_cat), encoding="utf-8")

    exit_code = seed_main([str(bad_file), "--dry-run"])

    assert exit_code == 1
    captured = capsys.readouterr()
    assert "Duplicate dex_number #1" in captured.err


@mock_aws
def test_seed_is_idempotent_and_preserves_enriched_fields_and_unlocks() -> None:
    dynamodb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(dynamodb)

    catalog = _sample_catalog()
    seed_catalog_to_dynamodb(
        catalog,
        regions_table_name="wildlife-dex-test-regions",
        region_species_table_name="wildlife-dex-test-region-species",
        dynamodb_resource=dynamodb,
        now_iso="2026-01-01T00:00:00+00:00",
    )

    region_species_table = dynamodb.Table("wildlife-dex-test-region-species")
    user_unlocks_table = dynamodb.Table("wildlife-dex-test-user-unlocks")

    # Simulate later AI enrichment on Common Snook and a user unlock + bonus discovery.
    region_species_table.update_item(
        Key={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
        UpdateExpression=(
            "SET regional_habitat = :rh, regulation_note = :rn, region_enriched_at = :ea"
        ),
        ExpressionAttributeValues={
            ":rh": "Mangrove shorelines, passes, and brackish estuaries.",
            ":rn": "FWC slot limit 28-33 inches; closed seasons apply.",
            ":ea": "2026-02-15T12:00:00+00:00",
        },
    )
    region_species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "trichechus-manatus",
            "dex_number": 9001,
            "common_name": "West Indian Manatee",
            "scientific_display_name": "Trichechus manatus",
            "category": "mammal",
            "habitat_type": "water",
            "native_status": "native",
            "is_bonus": True,
        }
    )
    user_unlocks_table.put_item(
        Item={
            "user_region_key": "user-1#swfl",
            "scientific_name": "centropomus-undecimalis",
            "sighting_count": 3,
            "trophy_photo_key": "users/user-1/snook.jpg",
        }
    )

    # Re-run seeder with an updated common name and one newly added species.
    updated_catalog = copy.deepcopy(catalog)
    updated_catalog["species"][0]["common_name"] = "Snook (Common)"
    updated_catalog["species"].append(
        {
            "dex_number": 3,
            "scientific_name": "sciaenops-ocellatus",
            "scientific_display_name": "Sciaenops ocellatus",
            "common_name": "Red Drum",
            "category": "fish",
            "habitat_type": "water",
            "native_status": "native",
        }
    )

    seed_catalog_to_dynamodb(
        updated_catalog,
        regions_table_name="wildlife-dex-test-regions",
        region_species_table_name="wildlife-dex-test-region-species",
        dynamodb_resource=dynamodb,
        now_iso="2026-03-01T00:00:00+00:00",
    )

    snook = region_species_table.get_item(
        Key={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    assert snook["common_name"] == "Snook (Common)"
    assert snook["created_at"] == "2026-01-01T00:00:00+00:00"
    assert snook["updated_at"] == "2026-03-01T00:00:00+00:00"
    assert snook["is_bonus"] is False
    # Enriched attributes MUST remain untouched!
    assert snook["regional_habitat"] == "Mangrove shorelines, passes, and brackish estuaries."
    assert snook["regulation_note"] == "FWC slot limit 28-33 inches; closed seasons apply."
    assert snook["region_enriched_at"] == "2026-02-15T12:00:00+00:00"

    # New species added
    red_drum = region_species_table.get_item(
        Key={"region_id": "swfl", "scientific_name": "sciaenops-ocellatus"}
    )["Item"]
    assert red_drum["dex_number"] == 3

    # Existing bonus species untouched
    manatee = region_species_table.get_item(
        Key={"region_id": "swfl", "scientific_name": "trichechus-manatus"}
    )["Item"]
    assert manatee["is_bonus"] is True

    # User unlock untouched
    unlock = user_unlocks_table.get_item(
        Key={"user_region_key": "user-1#swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    assert unlock["sighting_count"] == 3
    assert unlock["trophy_photo_key"] == "users/user-1/snook.jpg"


@mock_aws
def test_seed_second_region_sharing_species_with_swfl() -> None:
    dynamodb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(dynamodb)

    swfl = _sample_catalog("swfl", "Southwest Florida")
    texas = _sample_catalog("texas-gulf", "Texas Gulf Coast")
    texas["center_lat"] = 27.8006
    texas["center_lng"] = -97.3964
    texas["bounds"] = {"north": 29.8, "south": 25.9, "east": -93.8, "west": -97.8}
    texas["species"] = [
        {
            "dex_number": 10,
            "scientific_name": "centropomus-undecimalis",
            "scientific_display_name": "Centropomus undecimalis",
            "common_name": "Common Snook",
            "category": "fish",
            "habitat_type": "water",
            "native_status": "migratory",
        }
    ]

    seed_catalog_to_dynamodb(
        swfl,
        regions_table_name="wildlife-dex-test-regions",
        region_species_table_name="wildlife-dex-test-region-species",
        dynamodb_resource=dynamodb,
    )
    seed_catalog_to_dynamodb(
        texas,
        regions_table_name="wildlife-dex-test-regions",
        region_species_table_name="wildlife-dex-test-region-species",
        dynamodb_resource=dynamodb,
    )

    regions_table = dynamodb.Table("wildlife-dex-test-regions")
    region_species_table = dynamodb.Table("wildlife-dex-test-region-species")

    assert len(regions_table.scan()["Items"]) == 2
    swfl_snook = region_species_table.get_item(
        Key={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    tx_snook = region_species_table.get_item(
        Key={"region_id": "texas-gulf", "scientific_name": "centropomus-undecimalis"}
    )["Item"]

    assert swfl_snook["dex_number"] == 1
    assert swfl_snook["native_status"] == "native"
    assert tx_snook["dex_number"] == 10
    assert tx_snook["native_status"] == "migratory"
