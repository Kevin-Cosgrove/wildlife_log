"""Unit and moto tests for POST /uploads/presign Lambda handler."""

from __future__ import annotations

import json

import boto3
import pytest
from moto import mock_aws

from handlers.uploads import DEFAULT_MAX_UPLOAD_BYTES, PRESIGN_EXPIRES_SECONDS, handler
from shared.config import Settings


def _auth_event(body: dict | str | None, user_id: str = "user-42") -> dict:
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
        "body": json.dumps(body) if isinstance(body, dict) else body,
    }


def _test_settings() -> Settings:
    return Settings(
        environment="test",
        aws_region="us-east-1",
        gemini_api_key_ssm_param="/test/gemini",
        regions_table="",
        species_table="",
        region_species_table="",
        user_unlocks_table="",
        user_sightings_table="",
        photos_bucket="wildlife-dex-test-photos",
    )


def test_presign_requires_authentication() -> None:
    resp = handler(
        {"requestContext": {}, "body": json.dumps({"content_type": "image/jpeg", "content_length": 1024})},
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 401


@mock_aws
@pytest.mark.parametrize(
    ("mime", "expected_ext"),
    [
        ("image/jpeg", "jpg"),
        ("image/png", "png"),
        ("image/webp", "webp"),
        ("IMAGE/JPEG", "jpg"),
    ],
)
def test_presign_valid_image_returns_scoped_tmp_key_and_url(mime: str, expected_ext: str) -> None:
    s3 = boto3.client("s3", region_name="us-east-1")
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    resp = handler(
        _auth_event({"content_type": mime, "content_length": 350_000}, user_id="user-abc"),
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 200
    payload = json.loads(resp["body"])

    assert payload["upload_key"].startswith("tmp/user-abc/")
    assert payload["upload_key"].endswith(f".{expected_ext}")
    assert payload["content_type"] == mime.lower()
    assert payload["expires_in"] == PRESIGN_EXPIRES_SECONDS
    assert payload["max_bytes"] == DEFAULT_MAX_UPLOAD_BYTES
    assert "wildlife-dex-test-photos" in payload["upload_url"]
    assert payload["upload_key"] in payload["upload_url"]


@mock_aws
@pytest.mark.parametrize(
    "bad_mime",
    [
        "application/pdf",
        "text/plain",
        "image/gif",
        "image/svg+xml",
        "",
        None,
    ],
)
def test_presign_rejects_unsupported_mime_types(bad_mime: str | None) -> None:
    s3 = boto3.client("s3", region_name="us-east-1")
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    resp = handler(
        _auth_event({"content_type": bad_mime, "content_length": 100_000}),
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 400
    payload = json.loads(resp["body"])
    assert payload["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"


@mock_aws
def test_presign_rejects_oversized_upload() -> None:
    s3 = boto3.client("s3", region_name="us-east-1")
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    resp = handler(
        _auth_event({"content_type": "image/jpeg", "content_length": DEFAULT_MAX_UPLOAD_BYTES + 1}),
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 400
    payload = json.loads(resp["body"])
    assert payload["error"]["code"] == "FILE_TOO_LARGE"
    assert payload["error"]["details"]["max_bytes"] == DEFAULT_MAX_UPLOAD_BYTES


@mock_aws
@pytest.mark.parametrize("bad_length", [0, -10, "1024", True, None])
def test_presign_rejects_invalid_content_length(bad_length: object) -> None:
    s3 = boto3.client("s3", region_name="us-east-1")
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    resp = handler(
        _auth_event({"content_type": "image/jpeg", "content_length": bad_length}),
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 400
    payload = json.loads(resp["body"])
    assert payload["error"]["code"] == "INVALID_CONTENT_LENGTH"


@mock_aws
def test_presign_rejects_invalid_json_body() -> None:
    s3 = boto3.client("s3", region_name="us-east-1")
    s3.create_bucket(Bucket="wildlife-dex-test-photos")

    resp = handler(
        _auth_event("{not-valid-json"),
        s3_client=s3,
        settings=_test_settings(),
    )
    assert resp["statusCode"] == 400
    assert json.loads(resp["body"])["error"]["code"] == "INVALID_REQUEST"
