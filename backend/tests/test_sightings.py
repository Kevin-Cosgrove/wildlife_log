"""Unit and moto tests for POST /regions/{region_id}/sightings Lambda handler."""

from __future__ import annotations

import io
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import boto3
from moto import mock_aws
from PIL import Image

from handlers.sightings import create_sighting
from services.gemini_client import GeminiWildlifeClient, ManualSpeciesValidationResult
from shared.config import Settings


def _make_jpeg_bytes(width: int = 1200, height: int = 900, color: tuple[int, int, int] = (20, 120, 160)) -> bytes:
    img = Image.new("RGB", (width, height), color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def _auth_event(body: dict, *, region_id: str = "swfl", user_id: str = "user-1") -> dict:
    return {
        "requestContext": {
            "http": {"method": "POST"},
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": user_id,
                        "email": "angler@example.com",
                    }
                }
            },
        },
        "pathParameters": {"region_id": region_id},
        "body": json.dumps(body),
    }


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


def _setup_aws(ddb: boto3.resources.base.ServiceResource, s3: boto3.client) -> None:
    s3.create_bucket(Bucket="test-photos")

    ddb.create_table(
        TableName="test-regions",
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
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
            {"AttributeName": "user_region_key", "AttributeType": "S"},
            {"AttributeName": "user_species_key", "AttributeType": "S"},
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
            },
            {
                "IndexName": "by-user-species",
                "KeySchema": [
                    {"AttributeName": "user_species_key", "KeyType": "HASH"},
                    {"AttributeName": "observed_at", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            },
        ],
        BillingMode="PAY_PER_REQUEST",
    )

    ddb.Table("test-regions").put_item(
        Item={"region_id": "swfl", "display_name": "Southwest Florida", "is_active": True}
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
            "is_bonus": False,
        }
    )


def _grounded_ai_mock(payload: dict) -> GeminiWildlifeClient:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = SimpleNamespace(
        text=json.dumps(payload),
        parsed=None,
        candidates=[
            SimpleNamespace(
                grounding_metadata=SimpleNamespace(
                    grounding_chunks=[
                        SimpleNamespace(
                            web=SimpleNamespace(title="FWC Profile", uri="https://myfwc.com/profile")
                        )
                    ]
                )
            )
        ],
    )
    return GeminiWildlifeClient(genai_client=mock_genai)


@mock_aws
def test_first_unlock_and_repeat_sighting_for_seeded_species() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    # Upload 1st photo
    tmp_key_1 = "tmp/user-1/snook-1.jpg"
    s3.put_object(Bucket="test-photos", Key=tmp_key_1, Body=_make_jpeg_bytes(), ContentType="image/jpeg")

    ai = _grounded_ai_mock(
        {
            "common_name": "Common Snook",
            "scientific_display_name": "Centropomus undecimalis",
            "size_summary": "20-38 in",
            "weight_summary": "5-25 lb",
            "blurb": "Iconic Southwest Florida estuarine game fish with a bold black lateral line.",
            "safety_note": "Watch for sharp gill covers.",
            "is_venomous_or_hazardous": False,
            "citations": [],
            "native_status": "native",
            "regional_habitat": "Mangrove shorelines and passes.",
            "regulation_note": "FWC slot limit and seasonal closures apply.",
        }
    )

    resp1 = create_sighting(
        _auth_event(
            {
                "upload_key": tmp_key_1,
                "scientific_name": "centropomus-undecimalis",
                "common_name": "Common Snook",
                "observed_at": "2026-04-10T14:30:00Z",
                "location_label": "Pine Island Sound",
                "lat": 26.6215,
                "lng": -82.1422,
                "notes": "Caught on live pilchard.",
            }
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=ai,
        settings=_test_settings(),
        now_iso="2026-04-10T14:35:00+00:00",
    )

    assert resp1["statusCode"] == 201
    p1 = json.loads(resp1["body"])
    assert p1["newly_unlocked"] is True
    assert p1["unlock"]["sighting_count"] == 1
    assert p1["species"]["dex_number"] == 1
    assert p1["species"]["is_bonus"] is False
    assert p1["species"]["blurb"].startswith("Iconic")
    assert p1["sighting"]["location_label"] == "Pine Island Sound"
    assert p1["sighting"]["lat"] == 26.6215
    assert p1["sighting"]["lng"] == -82.1422

    # Confirm tmp/ deleted, original + 480px thumbnail written
    objs = [o["Key"] for o in s3.list_objects_v2(Bucket="test-photos").get("Contents", [])]
    assert tmp_key_1 not in objs
    assert p1["sighting"]["photo_key"] in objs
    assert p1["sighting"]["thumbnail_key"] in objs

    thumb_bytes = s3.get_object(Bucket="test-photos", Key=p1["sighting"]["thumbnail_key"])["Body"].read()
    with Image.open(io.BytesIO(thumb_bytes)) as thumb:
        assert max(thumb.size) <= 480

    # Upload 2nd sighting of the same species — should hit cache (0 Gemini calls) and return newly_unlocked=False
    tmp_key_2 = "tmp/user-1/snook-2.jpg"
    s3.put_object(Bucket="test-photos", Key=tmp_key_2, Body=_make_jpeg_bytes(color=(10, 90, 90)), ContentType="image/jpeg")

    zero_call_ai = MagicMock()
    resp2 = create_sighting(
        _auth_event(
            {
                "upload_key": tmp_key_2,
                "scientific_name": "centropomus-undecimalis",
                "common_name": "Common Snook",
                "observed_at": "2026-04-12T09:15:00Z",
                "location_label": "Sanibel Causeway",
                "notes": "Second snook at sunrise.",
            }
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=zero_call_ai,
        settings=_test_settings(),
        now_iso="2026-04-12T09:20:00+00:00",
    )

    assert resp2["statusCode"] == 201
    p2 = json.loads(resp2["body"])
    assert p2["newly_unlocked"] is False
    assert p2["unlock"]["sighting_count"] == 2
    # Trophy remains first photo until user explicitly swaps it
    assert p2["unlock"]["trophy_photo_key"] == p1["sighting"]["photo_key"]
    zero_call_ai.generate_grounded_json.assert_not_called()


@mock_aws
def test_bonus_discovery_auto_registers_atomic_dex_number_via_manual_override() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    tmp_key = "tmp/user-1/manta.jpg"
    s3.put_object(Bucket="test-photos", Key=tmp_key, Body=_make_jpeg_bytes(), ContentType="image/jpeg")

    mock_ai = _grounded_ai_mock(
        {
            "common_name": "Giant Manta Ray",
            "scientific_display_name": "Mobula birostris",
            "size_summary": "18-23 ft wingspan",
            "weight_summary": "Up to 3,000 lb",
            "blurb": "Massive filter-feeding ray occasionally spotted offshore in the Gulf of Mexico.",
            "safety_note": "Harmless filter feeder with no venomous tail barb.",
            "is_venomous_or_hazardous": False,
            "citations": [],
            "native_status": "migratory",
            "regional_habitat": "Offshore Gulf waters and coastal passes near Southwest Florida.",
            "regulation_note": "Federally listed as Threatened under the Endangered Species Act; do not disturb.",
        }
    )
    mock_ai.validate_manual_species = MagicMock(
        return_value=ManualSpeciesValidationResult(
            is_wildlife=True,
            valid_in_region=True,
            common_name="Giant Manta Ray",
            scientific_display_name="Mobula birostris",
            scientific_name_slug="mobula-birostris",
            category="fish",
            habitat_type="water",
            native_status="migratory",
        )
    )

    resp = create_sighting(
        _auth_event(
            {
                "upload_key": tmp_key,
                "manual_species_name": "Giant Manta Ray",
                "location_label": "Offshore Sanibel",
                "notes": "Cruising near the surface.",
            }
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 201
    payload = json.loads(resp["body"])
    assert payload["newly_unlocked"] is True
    assert payload["species"]["is_bonus"] is True
    assert payload["species"]["dex_number"] == 1001
    assert payload["species"]["scientific_name"] == "mobula-birostris"

    stored_rs = ddb.Table("test-region-species").get_item(
        Key={"region_id": "swfl", "scientific_name": "mobula-birostris"}
    )["Item"]
    assert stored_rs["is_bonus"] is True
    assert stored_rs["dex_number"] == 1001


@mock_aws
def test_manual_override_rejects_out_of_region_and_preserves_tmp_photo() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    tmp_key = "tmp/user-1/bear.jpg"
    s3.put_object(Bucket="test-photos", Key=tmp_key, Body=_make_jpeg_bytes(), ContentType="image/jpeg")

    mock_ai = MagicMock()
    mock_ai.validate_manual_species.return_value = ManualSpeciesValidationResult(
        is_wildlife=True,
        valid_in_region=False,
        rejection_reason="Polar Bears do not live in Southwest Florida.",
    )

    resp = create_sighting(
        _auth_event({"upload_key": tmp_key, "manual_species_name": "Polar Bear"}),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=mock_ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 422
    assert json.loads(resp["body"])["error"]["code"] == "INVALID_SPECIES_FOR_REGION"
    # Temporary photo remains intact for retry
    assert s3.head_object(Bucket="test-photos", Key=tmp_key)["ContentLength"] > 0


@mock_aws
def test_enrichment_failure_returns_503_and_preserves_tmp_photo() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    s3 = boto3.client("s3", region_name="us-east-1")
    _setup_aws(ddb, s3)

    tmp_key = "tmp/user-1/snook-retry.jpg"
    s3.put_object(Bucket="test-photos", Key=tmp_key, Body=_make_jpeg_bytes(), ContentType="image/jpeg")

    failing_genai = MagicMock()
    failing_genai.models.generate_content.side_effect = TimeoutError("503 upstream")
    ai = GeminiWildlifeClient(genai_client=failing_genai)

    resp = create_sighting(
        _auth_event(
            {
                "upload_key": tmp_key,
                "scientific_name": "centropomus-undecimalis",
                "common_name": "Common Snook",
            }
        ),
        dynamodb_resource=ddb,
        s3_client=s3,
        gemini_client=ai,
        settings=_test_settings(),
    )

    assert resp["statusCode"] == 503
    assert json.loads(resp["body"])["error"]["code"] == "ENRICHMENT_UNAVAILABLE"
    # Photo still present in tmp/, zero unlocks created
    assert s3.head_object(Bucket="test-photos", Key=tmp_key)["ContentLength"] > 0
    assert "Item" not in ddb.Table("test-user-unlocks").get_item(
        Key={"user_region_key": "user-1#swfl", "scientific_name": "centropomus-undecimalis"}
    )
