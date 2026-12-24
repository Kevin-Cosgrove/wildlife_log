"""Unit and moto tests for GET /regions Lambda handler."""

from __future__ import annotations

import json
from decimal import Decimal

import boto3
from moto import mock_aws

from handlers.regions import handler
from shared.config import Settings


def _auth_event(user_id: str = "user-1") -> dict:
    return {
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": user_id,
                        "email": "angler@example.com",
                    }
                }
            }
        }
    }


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


def _create_regions_table(ddb: boto3.resources.base.ServiceResource) -> None:
    ddb.create_table(
        TableName="wildlife-dex-test-regions",
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )


def test_regions_requires_authentication() -> None:
    resp = handler({"requestContext": {}}, settings=_test_settings())
    assert resp["statusCode"] == 401
    assert json.loads(resp["body"])["error"]["code"] == "UNAUTHORIZED"


@mock_aws
def test_regions_returns_empty_list_when_none_seeded() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_regions_table(ddb)

    resp = handler(_auth_event(), dynamodb_resource=ddb, settings=_test_settings())
    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])
    assert payload == {"regions": [], "default_region_id": None}


@mock_aws
def test_regions_returns_active_regions_with_swfl_first() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_regions_table(ddb)
    table = ddb.Table("wildlife-dex-test-regions")

    table.put_item(
        Item={
            "region_id": "texas-gulf",
            "display_name": "Texas Gulf Coast",
            "center_lat": Decimal("27.8006"),
            "center_lng": Decimal("-97.3964"),
            "default_zoom": 8,
            "bounds": {
                "north": Decimal("29.8"),
                "south": Decimal("25.9"),
                "east": Decimal("-93.8"),
                "west": Decimal("-97.8"),
            },
            "is_active": True,
            "seeded_species_count": 90,
        }
    )
    table.put_item(
        Item={
            "region_id": "alaska-draft",
            "display_name": "Alaska (Inactive)",
            "center_lat": Decimal("61.2"),
            "center_lng": Decimal("-149.9"),
            "default_zoom": 6,
            "bounds": {
                "north": Decimal("65.0"),
                "south": Decimal("58.0"),
                "east": Decimal("-140.0"),
                "west": Decimal("-155.0"),
            },
            "is_active": False,
        }
    )
    table.put_item(
        Item={
            "region_id": "everglades",
            "display_name": "Everglades",
            "center_lat": Decimal("25.74"),
            "center_lng": Decimal("-80.85"),
            "default_zoom": 10,
            "bounds": {
                "north": Decimal("26.1"),
                "south": Decimal("25.1"),
                "east": Decimal("-80.4"),
                "west": Decimal("-81.3"),
            },
            "is_active": True,
            "seeded_species_count": 110,
        }
    )
    table.put_item(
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
            "seeded_species_count": 135,
        }
    )

    resp = handler(_auth_event(), dynamodb_resource=ddb, settings=_test_settings())
    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])

    assert payload["default_region_id"] == "swfl"
    ids = [r["region_id"] for r in payload["regions"]]
    # swfl prioritized first, then alphabetical by display_name, inactive excluded
    assert ids == ["swfl", "everglades", "texas-gulf"]
    assert payload["regions"][0]["display_name"] == "Southwest Florida"
    assert payload["regions"][0]["default_zoom"] == 9
    assert payload["regions"][0]["bounds"]["north"] == 27.65
