"""Unit and moto tests for GET /regions/{region_id}/sightings/map Lambda handler."""

from __future__ import annotations

import json
import logging
from decimal import Decimal
from typing import Any

import boto3
import pytest
from moto import mock_aws

from handlers.sightings_map import handler
from shared.config import Settings


def _auth_event(
    *,
    region_id: str = "swfl",
    user_id: str = "user-a",
    query_params: dict[str, str] | None = None,
) -> dict[str, Any]:
    event: dict[str, Any] = {
        "requestContext": {
            "http": {"method": "GET"},
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": user_id,
                        "email": f"{user_id}@example.com",
                    }
                }
            },
        },
        "pathParameters": {"region_id": region_id},
    }
    if query_params:
        event["queryStringParameters"] = query_params
    return event


def _test_settings() -> Settings:
    return Settings(
        environment="test",
        aws_region="us-east-1",
        gemini_api_key_ssm_param="/test/gemini",
        regions_table="test-regions",
        species_table="test-species",
        region_species_table="test-region-species",
        user_unlocks_table="test-user-unlocks",
        user_sightings_table="test-user-sightings",
        photos_bucket="test-photos",
    )


def _setup_aws(ddb: Any, s3: Any) -> None:
    s3.create_bucket(Bucket="test-photos")

    ddb.create_table(
        TableName="test-regions",
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName="test-region-species",
        KeySchema=[
            {"AttributeName": "region_id", "KeyType": "HASH"},
            {"AttributeName": "scientific_name", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "region_id", "AttributeType": "S"},
            {"AttributeName": "scientific_name", "AttributeType": "S"},
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName="test-user-sightings",
        KeySchema=[
            {"AttributeName": "user_id", "KeyType": "HASH"},
            {"AttributeName": "sighting_id", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "user_id", "AttributeType": "S"},
            {"AttributeName": "sighting_id", "AttributeType": "S"},
            {"AttributeName": "user_region_key", "AttributeType": "S"},
            {"AttributeName": "observed_at", "AttributeType": "S"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "by-user-region",
                "KeySchema": [
                    {"AttributeName": "user_region_key", "KeyType": "HASH"},
                    {"AttributeName": "observed_at", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
        BillingMode="PAY_PER_REQUEST",
    )

    ddb.Table("test-regions").put_item(
        Item={
            "region_id": "swfl",
            "display_name": "Southwest Florida",
            "center_lat": Decimal("26.52"),
            "center_lng": Decimal("-81.95"),
            "default_zoom": 10,
            "bounds": {
                "north": Decimal("27.10"),
                "south": Decimal("25.80"),
                "east": Decimal("-81.20"),
                "west": Decimal("-82.45"),
            },
            "is_active": True,
        }
    )
    ddb.Table("test-regions").put_item(
        Item={
            "region_id": "inactive-region",
            "display_name": "Inactive Region",
            "is_active": False,
        }
    )

    rs_table = ddb.Table("test-region-species")
    rs_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "scientific_display_name": "Centropomus undecimalis",
            "common_name": "Common Snook",
            "dex_number": 1,
            "category": "fish",
            "habitat_type": "water",
            "is_bonus": False,
        }
    )
    rs_table.put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "gopherus-polyphemus",
            "scientific_display_name": "Gopherus polyphemus",
            "common_name": "Gopher Tortoise",
            "dex_number": 14,
            "category": "reptile_amphibian",
            "habitat_type": "land",
            "is_bonus": False,
        }
    )


@mock_aws
def test_per_user_isolation_and_filters_out_non_geo_sightings(caplog: pytest.LogCaptureFixture) -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    sightings = ddb.Table("test-user-sightings")
    # User A geo-tagged sighting 1 (older)
    sightings.put_item(
        Item={
            "user_id": "user-a",
            "sighting_id": "sight-a-1",
            "user_region_key": "user-a#swfl",
            "user_species_key": "user-a#swfl#centropomus-undecimalis",
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "observed_at": "2026-04-10T12:00:00+00:00",
            "photo_key": "users/user-a/sightings/sight-a-1/original.jpg",
            "thumbnail_key": "users/user-a/sightings/sight-a-1/thumb.jpg",
            "location_label": "Pine Island Sound",
            "lat": Decimal("26.621512"),
            "lng": Decimal("-82.142234"),
            "notes": "Caught near mangrove point.",
        }
    )
    # User A geo-tagged sighting 2 (newer)
    sightings.put_item(
        Item={
            "user_id": "user-a",
            "sighting_id": "sight-a-2",
            "user_region_key": "user-a#swfl",
            "user_species_key": "user-a#swfl#gopherus-polyphemus",
            "region_id": "swfl",
            "scientific_name": "gopherus-polyphemus",
            "observed_at": "2026-04-12T15:30:00+00:00",
            "photo_key": "users/user-a/sightings/sight-a-2/original.jpg",
            "thumbnail_key": "users/user-a/sightings/sight-a-2/thumb.jpg",
            "location_label": "Estero Scrub Preserve",
            "lat": Decimal("26.4381"),
            "lng": Decimal("-81.8067"),
            "notes": "Safely relocated off trail.",
        }
    )
    # User A non-geo-tagged sighting (must be omitted)
    sightings.put_item(
        Item={
            "user_id": "user-a",
            "sighting_id": "sight-a-no-gps",
            "user_region_key": "user-a#swfl",
            "user_species_key": "user-a#swfl#centropomus-undecimalis",
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "observed_at": "2026-04-13T09:00:00+00:00",
            "photo_key": "users/user-a/sightings/sight-a-no-gps/original.jpg",
            "thumbnail_key": "users/user-a/sightings/sight-a-no-gps/thumb.jpg",
            "notes": "No EXIF GPS on this photo.",
        }
    )
    # User A sighting in a different region (must be omitted)
    sightings.put_item(
        Item={
            "user_id": "user-a",
            "sighting_id": "sight-a-other-region",
            "user_region_key": "user-a#keys",
            "user_species_key": "user-a#keys#centropomus-undecimalis",
            "region_id": "keys",
            "scientific_name": "centropomus-undecimalis",
            "observed_at": "2026-04-14T09:00:00+00:00",
            "photo_key": "users/user-a/sightings/sight-a-other-region/original.jpg",
            "thumbnail_key": "users/user-a/sightings/sight-a-other-region/thumb.jpg",
            "lat": Decimal("24.7160"),
            "lng": Decimal("-81.0903"),
            "notes": "Florida Keys trip.",
        }
    )
    # User B geo-tagged sighting in swfl (must NEVER leak to User A)
    sightings.put_item(
        Item={
            "user_id": "user-b",
            "sighting_id": "sight-b-secret-spot",
            "user_region_key": "user-b#swfl",
            "user_species_key": "user-b#swfl#centropomus-undecimalis",
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "observed_at": "2026-04-15T10:00:00+00:00",
            "photo_key": "users/user-b/sightings/sight-b-secret-spot/original.jpg",
            "thumbnail_key": "users/user-b/sightings/sight-b-secret-spot/thumb.jpg",
            "location_label": "User B Secret Fishing Hole",
            "lat": Decimal("26.5555"),
            "lng": Decimal("-82.0555"),
            "notes": "Private spot.",
        }
    )

    with caplog.at_level(logging.INFO, logger="handlers.sightings_map"):
        resp = handler(
            # Even if a client attempts to spoof user_id via query string, JWT sub governs.
            _auth_event(region_id="swfl", user_id="user-a", query_params={"user_id": "user-b"}),
            dynamodb_resource=ddb,
            s3_client=s3,
            settings=_test_settings(),
        )

    assert resp["statusCode"] == 200
    assert resp["headers"]["Cache-Control"] == "no-store"
    payload = json.loads(resp["body"])
    assert payload["region_id"] == "swfl"
    assert payload["count"] == 2
    assert payload["region"]["center_lat"] == 26.52
    assert payload["region"]["center_lng"] == -81.95
    assert payload["region"]["default_zoom"] == 10

    returned_ids = [s["sighting_id"] for s in payload["sightings"]]
    assert returned_ids == ["sight-a-2", "sight-a-1"]
    assert "sight-a-no-gps" not in returned_ids
    assert "sight-a-other-region" not in returned_ids
    assert "sight-b-secret-spot" not in returned_ids

    tortoise = payload["sightings"][0]
    assert tortoise["common_name"] == "Gopher Tortoise"
    assert tortoise["scientific_name"] == "gopherus-polyphemus"
    assert tortoise["scientific_display_name"] == "Gopherus polyphemus"
    assert tortoise["dex_number"] == 14
    assert tortoise["category"] == "reptile_amphibian"
    assert tortoise["habitat_type"] == "land"
    assert tortoise["location_label"] == "Estero Scrub Preserve"
    assert tortoise["lat"] == pytest.approx(26.4381)
    assert tortoise["lng"] == pytest.approx(-81.8067)
    assert tortoise["notes"] == "Safely relocated off trail."
    assert "users/user-a/sightings/sight-a-2/thumb.jpg" in tortoise["thumbnail_url"]

    snook = payload["sightings"][1]
    assert snook["common_name"] == "Common Snook"
    assert snook["dex_number"] == 1
    assert snook["category"] == "fish"
    assert snook["habitat_type"] == "water"
    assert snook["lat"] == pytest.approx(26.621512)
    assert snook["lng"] == pytest.approx(-82.142234)
    assert "users/user-a/sightings/sight-a-1/thumb.jpg" in snook["thumbnail_url"]

    # Verify structured logs contain count and region_id, and NEVER leak coordinates or labels.
    log_text = "\n".join(rec.getMessage() for rec in caplog.records)
    assert "region_id=swfl" in log_text
    assert "sighting_count=2" in log_text
    assert "26.621512" not in log_text
    assert "-82.142234" not in log_text
    assert "26.4381" not in log_text
    assert "-81.8067" not in log_text
    assert "Pine Island Sound" not in log_text

    # Confirm User B sees only User B's sighting
    resp_b = handler(
        _auth_event(region_id="swfl", user_id="user-b"),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp_b["statusCode"] == 200
    payload_b = json.loads(resp_b["body"])
    assert payload_b["count"] == 1
    assert payload_b["sightings"][0]["sighting_id"] == "sight-b-secret-spot"


@mock_aws
def test_empty_geo_sightings_returns_empty_list() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    resp = handler(
        _auth_event(region_id="swfl", user_id="user-empty"),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])
    assert payload["count"] == 0
    assert payload["sightings"] == []


@mock_aws
def test_auth_and_validation_errors() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    unauth = handler({"pathParameters": {"region_id": "swfl"}}, dynamodb_resource=ddb, s3_client=s3, settings=_test_settings())
    assert unauth["statusCode"] == 401

    bad_region = handler(
        _auth_event(region_id="INVALID_REGION!"),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert bad_region["statusCode"] == 400

    inactive = handler(
        _auth_event(region_id="inactive-region"),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert inactive["statusCode"] == 404

    missing = handler(
        _auth_event(region_id="does-not-exist"),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert missing["statusCode"] == 404
