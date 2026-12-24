"""Unit and moto tests for GET /regions/{region_id}/dex Lambda handler."""

from __future__ import annotations

import json
from decimal import Decimal

import boto3
from moto import mock_aws

from handlers.dex import handler
from shared.config import Settings


def _auth_event(region_id: str | None = "swfl", user_id: str = "user-1") -> dict:
    event: dict = {
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": user_id,
                        "email": "angler@example.com",
                    }
                }
            }
        },
        "pathParameters": {} if region_id is None else {"region_id": region_id},
    }
    return event


def _test_settings() -> Settings:
    return Settings(
        environment="test",
        aws_region="us-east-1",
        gemini_api_key_ssm_param="/test/gemini",
        regions_table="wildlife-dex-test-regions",
        species_table="wildlife-dex-test-species",
        region_species_table="wildlife-dex-test-region-species",
        user_unlocks_table="wildlife-dex-test-user-unlocks",
        user_sightings_table="wildlife-dex-test-user-sightings",
        photos_bucket="wildlife-dex-test-photos",
    )


def _setup_aws_resources(ddb: boto3.resources.base.ServiceResource, s3: boto3.client) -> None:
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    ddb.create_table(
        TableName="wildlife-dex-test-regions",
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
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
    ddb.create_table(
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

    ddb.Table("wildlife-dex-test-regions").put_item(
        Item={
            "region_id": "swfl",
            "display_name": "Southwest Florida",
            "center_lat": Decimal("26.5629"),
            "center_lng": Decimal("-81.9495"),
            "default_zoom": 9,
            "bounds": {
                "north": Decimal("27.65"),
                "south": Decimal("25.45"),
                "east": Decimal("-80.85"),
                "west": Decimal("-82.85"),
            },
            "is_active": True,
        }
    )

    species_table = ddb.Table("wildlife-dex-test-region-species")
    species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "scientific_display_name": "Centropomus undecimalis",
            "common_name": "Common Snook",
            "dex_number": 1,
            "category": "fish",
            "habitat_type": "water",
            "native_status": "native",
            "is_bonus": False,
            "regional_habitat": "Mangrove estuaries",
        }
    )
    species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "iguana-iguana",
            "scientific_display_name": "Iguana iguana",
            "common_name": "Green Iguana",
            "dex_number": 67,
            "category": "reptile_amphibian",
            "habitat_type": "both",
            "native_status": "invasive",
            "is_bonus": False,
        }
    )
    species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "gopherus-polyphemus",
            "scientific_display_name": "Gopherus polyphemus",
            "common_name": "Gopher Tortoise",
            "dex_number": 48,
            "category": "reptile_amphibian",
            "habitat_type": "land",
            "native_status": "native",
            "is_bonus": False,
        }
    )
    # Bonus entry discovered by another user (should NOT appear for user-1)
    species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "phoenicopterus-ruber",
            "scientific_display_name": "Phoenicopterus ruber",
            "common_name": "American Flamingo",
            "dex_number": 9001,
            "category": "bird",
            "habitat_type": "both",
            "native_status": "migratory",
            "is_bonus": True,
        }
    )
    # Bonus entry discovered by user-1 (SHOULD appear for user-1 as unlocked bonus)
    species_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "manta-birostris",
            "scientific_display_name": "Manta birostris",
            "common_name": "Giant Manta Ray",
            "dex_number": 9002,
            "category": "fish",
            "habitat_type": "water",
            "native_status": "migratory",
            "is_bonus": True,
        }
    )


def test_dex_requires_authentication() -> None:
    resp = handler({"requestContext": {}, "pathParameters": {"region_id": "swfl"}}, settings=_test_settings())
    assert resp["statusCode"] == 401


@mock_aws
def test_dex_returns_404_for_unknown_region() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws_resources(ddb, s3)

    resp = handler(_auth_event(region_id="unknown-region"), dynamodb_resource=ddb, s3_client=s3, settings=_test_settings())
    assert resp["statusCode"] == 404
    assert json.loads(resp["body"])["error"]["code"] == "REGION_NOT_FOUND"


@mock_aws
def test_dex_zero_unlocks_strips_all_locked_names_and_excludes_unowned_bonus() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws_resources(ddb, s3)

    resp = handler(_auth_event(user_id="fresh-user"), dynamodb_resource=ddb, s3_client=s3, settings=_test_settings())
    assert resp["statusCode"] == 200
    raw_body = resp["body"]
    payload = json.loads(raw_body)

    # Zero identifying text of any locked species or other users' bonus species may leak over the wire!
    for forbidden in (
        "Common Snook",
        "centropomus-undecimalis",
        "Centropomus",
        "Green Iguana",
        "iguana-iguana",
        "Gopher Tortoise",
        "gopherus-polyphemus",
        "American Flamingo",
        "phoenicopterus-ruber",
        "Giant Manta Ray",
        "manta-birostris",
        "Mangrove estuaries",
    ):
        assert forbidden not in raw_body, f"Leaked locked species data in wire payload: {forbidden}"

    entries = payload["entries"]
    assert len(entries) == 3
    assert [e["dex_number"] for e in entries] == [1, 48, 67]

    for entry in entries:
        assert set(entry.keys()) == {"dex_number", "locked", "category", "habitat_type", "is_bonus"}
        assert entry["locked"] is True
        assert entry["is_bonus"] is False

    summary = payload["summary"]
    assert summary["total_seeded"] == 3
    assert summary["unlocked_seeded"] == 0
    assert summary["bonus_unlocked"] == 0
    assert summary["total_unlocked"] == 0
    # Habitat breakdown: #1 water, #48 land, #67 both -> land=2, water=2
    assert summary["habitats"]["land"] == {"total": 2, "unlocked": 0}
    assert summary["habitats"]["water"] == {"total": 2, "unlocked": 0}
    assert summary["categories"]["fish"] == {"total": 1, "unlocked": 0}
    assert summary["categories"]["reptile_amphibian"] == {"total": 2, "unlocked": 0}


@mock_aws
def test_dex_merges_user_unlocks_presigns_trophy_and_includes_owned_bonus_only() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws_resources(ddb, s3)

    unlocks = ddb.Table("wildlife-dex-test-user-unlocks")
    unlocks.put_item(
        Item={
            "user_region_key": "user-1#swfl",
            "scientific_name": "centropomus-undecimalis",
            "sighting_count": 4,
            "trophy_photo_key": "users/user-1/sightings/snook-trophy.jpg",
            "unlocked_at": "2026-04-01T14:20:00Z",
        }
    )
    unlocks.put_item(
        Item={
            "user_region_key": "user-1#swfl",
            "scientific_name": "manta-birostris",
            "sighting_count": 1,
            "trophy_photo_key": "users/user-1/sightings/manta.jpg",
            "unlocked_at": "2026-04-02T10:00:00Z",
        }
    )
    # Another user's unlock of Green Iguana must NOT unlock it for user-1
    unlocks.put_item(
        Item={
            "user_region_key": "user-2#swfl",
            "scientific_name": "iguana-iguana",
            "sighting_count": 2,
            "trophy_photo_key": "users/user-2/iguana.jpg",
        }
    )

    resp = handler(_auth_event(user_id="user-1"), dynamodb_resource=ddb, s3_client=s3, settings=_test_settings())
    assert resp["statusCode"] == 200
    raw_body = resp["body"]
    payload = json.loads(raw_body)

    # Locked species & other users' bonus entries still never leak
    for forbidden in ("Green Iguana", "iguana-iguana", "Gopher Tortoise", "American Flamingo"):
        assert forbidden not in raw_body

    entries = payload["entries"]
    assert len(entries) == 4
    assert [e["dex_number"] for e in entries] == [1, 48, 67, 9002]

    snook = entries[0]
    assert snook["locked"] is False
    assert snook["common_name"] == "Common Snook"
    assert snook["scientific_name"] == "centropomus-undecimalis"
    assert snook["scientific_display_name"] == "Centropomus undecimalis"
    assert snook["native_status"] == "native"
    assert snook["sighting_count"] == 4
    assert snook["is_bonus"] is False
    assert snook["trophy_photo_url"] is not None
    assert "wildlife-dex-test-photos" in snook["trophy_photo_url"]
    assert "snook-trophy.jpg" in snook["trophy_photo_url"]

    assert entries[1]["locked"] is True
    assert entries[2]["locked"] is True

    manta = entries[3]
    assert manta["locked"] is False
    assert manta["is_bonus"] is True
    assert manta["common_name"] == "Giant Manta Ray"
    assert manta["trophy_photo_url"] is not None

    summary = payload["summary"]
    assert summary["total_seeded"] == 3
    assert summary["unlocked_seeded"] == 1
    assert summary["bonus_unlocked"] == 1
    assert summary["total_unlocked"] == 2
    assert summary["habitats"]["water"] == {"total": 2, "unlocked": 1}
    assert summary["habitats"]["land"] == {"total": 2, "unlocked": 0}
    assert summary["categories"]["fish"] == {"total": 1, "unlocked": 1}
