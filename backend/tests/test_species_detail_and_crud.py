"""Unit and moto tests for species detail, sighting edit/delete, trophy swap, and spoiler protection."""

from __future__ import annotations

import json

import boto3
from moto import mock_aws

from handlers.sightings import delete_sighting, update_sighting
from handlers.species_detail import get_species_detail, set_trophy_photo
from shared.config import Settings


def _auth_event(
    *,
    method: str,
    user_id: str = "user-1",
    path_params: dict | None = None,
    body: dict | None = None,
) -> dict:
    event: dict = {
        "requestContext": {
            "http": {"method": method},
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": user_id,
                        "email": "angler@example.com",
                    }
                }
            },
        },
        "pathParameters": path_params or {},
    }
    if body is not None:
        event["body"] = json.dumps(body)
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


def _setup_populated_aws(ddb: boto3.resources.base.ServiceResource, s3: boto3.client) -> None:
    s3.create_bucket(Bucket="test-photos")

    ddb.create_table(
        TableName="test-species",
        KeySchema=[{"AttributeName": "scientific_name", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "scientific_name", "AttributeType": "S"}],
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
        TableName="test-user-unlocks",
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
    ddb.create_table(
        TableName="test-user-sightings",
        KeySchema=[
            {"AttributeName": "user_id", "KeyType": "HASH"},
            {"AttributeName": "sighting_id", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "user_id", "AttributeType": "S"},
            {"AttributeName": "sighting_id", "AttributeType": "S"},
            {"AttributeName": "user_species_key", "AttributeType": "S"},
            {"AttributeName": "observed_at", "AttributeType": "S"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "by-user-species",
                "KeySchema": [
                    {"AttributeName": "user_species_key", "KeyType": "HASH"},
                    {"AttributeName": "observed_at", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
        BillingMode="PAY_PER_REQUEST",
    )

    ddb.Table("test-species").put_item(
        Item={
            "scientific_name": "centropomus-undecimalis",
            "common_name": "Common Snook",
            "scientific_display_name": "Centropomus undecimalis",
            "size_summary": "20-38 in",
            "weight_summary": "5-25 lb",
            "blurb": "Sleek silvery estuarine game fish.",
            "safety_note": "Watch sharp gill covers.",
            "is_venomous_or_hazardous": False,
            "citations": [{"title": "FWC", "url": "https://myfwc.com/snook"}],
            "enriched_at": "2026-04-01T00:00:00+00:00",
        }
    )
    ddb.Table("test-region-species").put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "centropomus-undecimalis",
            "scientific_display_name": "Centropomus undecimalis",
            "common_name": "Common Snook",
            "dex_number": 1,
            "category": "fish",
            "habitat_type": "water",
            "native_status": "native",
            "regional_habitat": "Mangrove creeks and Gulf passes.",
            "regulation_note": "Slot limit 28-33 in.",
            "region_enriched_at": "2026-04-01T00:00:00+00:00",
            "is_bonus": False,
        }
    )

    for sid, obs in (
        ("sighting-1", "2026-04-01T10:00:00+00:00"),
        ("sighting-2", "2026-04-05T15:30:00+00:00"),
    ):
        photo_key = f"users/user-1/sightings/{sid}/original.jpg"
        thumb_key = f"users/user-1/sightings/{sid}/thumb.jpg"
        s3.put_object(Bucket="test-photos", Key=photo_key, Body=b"orig", ContentType="image/jpeg")
        s3.put_object(Bucket="test-photos", Key=thumb_key, Body=b"thumb", ContentType="image/jpeg")
        ddb.Table("test-user-sightings").put_item(
            Item={
                "user_id": "user-1",
                "sighting_id": sid,
                "user_region_key": "user-1#swfl",
                "user_species_key": "user-1#swfl#centropomus-undecimalis",
                "region_id": "swfl",
                "scientific_name": "centropomus-undecimalis",
                "observed_at": obs,
                "photo_key": photo_key,
                "thumbnail_key": thumb_key,
                "location_label": "Pine Island",
                "notes": f"Notes for {sid}",
            }
        )

    ddb.Table("test-user-unlocks").put_item(
        Item={
            "user_region_key": "user-1#swfl",
            "scientific_name": "centropomus-undecimalis",
            "sighting_count": 2,
            "trophy_photo_key": "users/user-1/sightings/sighting-1/original.jpg",
            "trophy_sighting_id": "sighting-1",
            "unlocked_at": "2026-04-01T10:00:00+00:00",
            "first_seen_at": "2026-04-01T10:00:00+00:00",
            "last_seen_at": "2026-04-05T15:30:00+00:00",
        }
    )


@mock_aws
def test_get_species_detail_enforces_403_spoiler_protection_for_locked_species() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_populated_aws(ddb, s3)

    # user-2 has NOT unlocked Common Snook -> MUST get HTTP 403 without any species text leaking!
    resp = get_species_detail(
        _auth_event(
            method="GET",
            user_id="user-2",
            path_params={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 403
    assert "Common Snook" not in resp["body"]
    assert "Mangrove creeks" not in resp["body"]
    assert json.loads(resp["body"])["error"]["code"] == "SPECIES_LOCKED"


@mock_aws
def test_get_species_detail_returns_profile_badges_and_chronological_sightings() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_populated_aws(ddb, s3)

    resp = get_species_detail(
        _auth_event(
            method="GET",
            user_id="user-1",
            path_params={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])
    assert payload["species"]["common_name"] == "Common Snook"
    assert payload["species"]["size_summary"] == "20-38 in"
    assert payload["species"]["regulation_note"] == "Slot limit 28-33 in."
    assert len(payload["species"]["citations"]) == 1
    assert payload["unlock"]["sighting_count"] == 2
    # Newest sighting first
    assert [s["sighting_id"] for s in payload["sightings"]] == ["sighting-2", "sighting-1"]
    assert payload["sightings"][1]["is_trophy"] is True
    assert payload["sightings"][0]["is_trophy"] is False
    assert "sighting-1/original.jpg" in payload["species"]["trophy_photo_url"]


@mock_aws
def test_patch_sighting_updates_fields_and_blocks_other_users() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_populated_aws(ddb, s3)

    # Other user cannot edit user-1's sighting
    forbidden_resp = update_sighting(
        _auth_event(
            method="PATCH",
            user_id="user-2",
            path_params={"sighting_id": "sighting-1"},
            body={"notes": "hijacked"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert forbidden_resp["statusCode"] == 404

    ok_resp = update_sighting(
        _auth_event(
            method="PATCH",
            user_id="user-1",
            path_params={"sighting_id": "sighting-1"},
            body={
                "notes": "Released healthy at the dock",
                "location_label": "Captiva Pass",
                "observed_at": "2026-04-02T11:00:00Z",
            },
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert ok_resp["statusCode"] == 200
    updated = json.loads(ok_resp["body"])["sighting"]
    assert updated["notes"] == "Released healthy at the dock"
    assert updated["location_label"] == "Captiva Pass"
    assert updated["observed_at"] == "2026-04-02T11:00:00+00:00"


@mock_aws
def test_put_trophy_photo_swaps_trophy_and_blocks_other_users() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_populated_aws(ddb, s3)

    resp = set_trophy_photo(
        _auth_event(
            method="PUT",
            user_id="user-1",
            path_params={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
            body={"sighting_id": "sighting-2"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])
    assert payload["trophy_sighting_id"] == "sighting-2"
    assert "sighting-2/original.jpg" in payload["trophy_photo_url"]

    # Confirm DynamoDB updated
    unlock = ddb.Table("test-user-unlocks").get_item(
        Key={"user_region_key": "user-1#swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    assert unlock["trophy_photo_key"] == "users/user-1/sightings/sighting-2/original.jpg"

    # Cross-user attempt gets 403 (not unlocked for user-2)
    other_resp = set_trophy_photo(
        _auth_event(
            method="PUT",
            user_id="user-2",
            path_params={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
            body={"sighting_id": "sighting-2"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert other_resp["statusCode"] == 403


@mock_aws
def test_delete_trophy_sighting_promotes_next_photo_and_deleting_last_relocks_preserving_cache() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_populated_aws(ddb, s3)

    # Delete sighting-1 (currently the trophy!) -> should promote sighting-2 and decrement count to 1
    resp1 = delete_sighting(
        _auth_event(
            method="DELETE",
            user_id="user-1",
            path_params={"sighting_id": "sighting-1"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp1["statusCode"] == 200
    p1 = json.loads(resp1["body"])
    assert p1["relocked"] is False
    assert p1["remaining_sightings"] == 1
    assert p1["new_trophy_sighting_id"] == "sighting-2"
    assert "sighting-2/original.jpg" in p1["new_trophy_photo_url"]

    unlock_after_1 = ddb.Table("test-user-unlocks").get_item(
        Key={"user_region_key": "user-1#swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    assert unlock_after_1["sighting_count"] == 1
    assert unlock_after_1["trophy_photo_key"] == "users/user-1/sightings/sighting-2/original.jpg"

    # Delete sighting-2 (the last remaining sighting!) -> should delete UserUnlocks (re-lock) while preserving Species cache!
    resp2 = delete_sighting(
        _auth_event(
            method="DELETE",
            user_id="user-1",
            path_params={"sighting_id": "sighting-2"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp2["statusCode"] == 200
    p2 = json.loads(resp2["body"])
    assert p2["relocked"] is True
    assert p2["remaining_sightings"] == 0
    assert p2["new_trophy_photo_url"] is None

    # UserUnlocks deleted
    assert "Item" not in ddb.Table("test-user-unlocks").get_item(
        Key={"user_region_key": "user-1#swfl", "scientific_name": "centropomus-undecimalis"}
    )
    # Global Species cache remains intact!
    assert "Item" in ddb.Table("test-species").get_item(
        Key={"scientific_name": "centropomus-undecimalis"}
    )
    # S3 objects cleaned up
    assert s3.list_objects_v2(Bucket="test-photos").get("Contents", []) == []

    # Subsequent GET /species returns 403 again
    locked_again = get_species_detail(
        _auth_event(
            method="GET",
            user_id="user-1",
            path_params={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"},
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        settings=_test_settings(),
    )
    assert locked_again["statusCode"] == 403
