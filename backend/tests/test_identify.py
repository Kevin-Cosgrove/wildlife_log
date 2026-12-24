"""Unit and moto tests for POST /regions/{region_id}/identify Lambda handler."""

from __future__ import annotations

import json
from unittest.mock import MagicMock

import boto3
from moto import mock_aws

from handlers.identify import handler
from services.gemini_client import (
    GeminiClientError,
    IdentificationResult,
    SpeciesCandidate,
)
from shared.config import Settings


def _auth_event(
    body: dict,
    *,
    region_id: str = "swfl",
    user_id: str = "user-1",
) -> dict:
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
        },
        "pathParameters": {"region_id": region_id},
        "body": json.dumps(body),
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


def _setup_resources(ddb: boto3.resources.base.ServiceResource, s3: boto3.client) -> None:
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
        ],
        BillingMode="PAY_PER_REQUEST",
    )

    ddb.Table("wildlife-dex-test-regions").put_item(
        Item={
            "region_id": "swfl",
            "display_name": "Southwest Florida",
            "is_active": True,
        }
    )
    ddb.Table("wildlife-dex-test-region-species").put_item(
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
        }
    )
    # Non-candidate species in catalog must NEVER leak into identify output
    ddb.Table("wildlife-dex-test-region-species").put_item(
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


@mock_aws
def test_identify_rejects_cross_user_upload_key_with_403() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    s3.put_object(
        Bucket="wildlife-dex-test-photos",
        Key="tmp/user-2/secret.jpg",
        Body=b"jpeg-bytes",
        ContentType="image/jpeg",
    )

    mock_ai = MagicMock()
    resp = handler(
        _auth_event({"upload_key": "tmp/user-2/secret.jpg"}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 403
    assert json.loads(resp["body"])["error"]["code"] == "FORBIDDEN_UPLOAD_KEY"
    mock_ai.identify_wildlife_image.assert_not_called()


@mock_aws
def test_identify_rejects_path_traversal_key_with_403() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    resp = handler(
        _auth_event({"upload_key": "tmp/user-1/../user-2/secret.jpg"}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=MagicMock(),
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 403


@mock_aws
def test_identify_returns_seeded_top_match_and_bonus_runner_up() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    upload_key = "tmp/user-1/snook123.jpg"
    s3.put_object(
        Bucket="wildlife-dex-test-photos",
        Key=upload_key,
        Body=b"snook-image-bytes",
        ContentType="image/jpeg",
    )

    mock_ai = MagicMock()
    mock_ai.identify_wildlife_image.return_value = IdentificationResult(
        is_wildlife=True,
        valid_in_region=True,
        candidates=[
            SpeciesCandidate(
                common_name="Common Snook",
                scientific_display_name="Centropomus undecimalis",
                scientific_name_slug="centropomus-undecimalis",
                confidence=0.95,
                category="fish",
                habitat_type="water",
                brief_distinguishing_note="Bold black lateral line.",
            ),
            SpeciesCandidate(
                common_name="Fat Snook",
                scientific_display_name="Centropomus parallelus",
                scientific_name_slug="centropomus-parallelus",
                confidence=0.31,
                category="fish",
                habitat_type="water",
                brief_distinguishing_note="Deeper body profile than Common Snook.",
            ),
        ],
    )

    resp = handler(
        _auth_event({"upload_key": upload_key}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 200
    assert "Gopher Tortoise" not in resp["body"]
    payload = json.loads(resp["body"])
    assert payload["valid_in_region"] is True
    assert payload["is_wildlife"] is True
    assert payload["top_match"]["scientific_name"] == "centropomus-undecimalis"
    assert payload["top_match"]["catalog_status"] == "seeded"
    assert payload["top_match"]["dex_number"] == 1
    assert payload["top_match"]["is_bonus"] is False
    assert len(payload["runner_ups"]) == 1
    assert payload["runner_ups"][0]["scientific_name"] == "centropomus-parallelus"
    assert payload["runner_ups"][0]["catalog_status"] == "bonus"
    assert payload["runner_ups"][0]["is_bonus"] is True
    assert payload["runner_ups"][0]["dex_number"] is None


@mock_aws
def test_identify_returns_friendly_out_of_region_rejection() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    upload_key = "tmp/user-1/polar.jpg"
    s3.put_object(
        Bucket="wildlife-dex-test-photos",
        Key=upload_key,
        Body=b"polar-bear-bytes",
        ContentType="image/jpeg",
    )

    mock_ai = MagicMock()
    mock_ai.identify_wildlife_image.return_value = IdentificationResult(
        is_wildlife=True,
        valid_in_region=False,
        rejection_reason="Polar Bears are Arctic mammals and are not found in Southwest Florida.",
        candidates=[],
    )

    resp = handler(
        _auth_event({"upload_key": upload_key}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])
    assert payload["valid_in_region"] is False
    assert payload["top_match"] is None
    assert payload["candidates"] == []
    assert "Southwest Florida" in payload["rejection_reason"]


@mock_aws
def test_identify_returns_404_when_tmp_upload_missing() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    resp = handler(
        _auth_event({"upload_key": "tmp/user-1/missing.jpg"}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=MagicMock(),
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 404
    assert json.loads(resp["body"])["error"]["code"] == "UPLOAD_NOT_FOUND"


@mock_aws
def test_identify_returns_503_on_gemini_failure() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_resources(ddb, s3)

    upload_key = "tmp/user-1/photo.jpg"
    s3.put_object(Bucket="wildlife-dex-test-photos", Key=upload_key, Body=b"img", ContentType="image/jpeg")

    mock_ai = MagicMock()
    mock_ai.identify_wildlife_image.side_effect = GeminiClientError("timeout")

    resp = handler(
        _auth_event({"upload_key": upload_key}, user_id="user-1"),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 503
    assert json.loads(resp["body"])["error"]["code"] == "IDENTIFICATION_UNAVAILABLE"
