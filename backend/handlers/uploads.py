"""POST /uploads/presign Lambda handler issuing scoped, validated S3 PUT URLs."""

from __future__ import annotations

import base64
import json
import os
import uuid
from typing import Any, Mapping

import boto3

from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

ALLOWED_MIME_TO_EXT: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MiB
PRESIGN_EXPIRES_SECONDS = 300  # 5 minutes


def _get_s3_client(aws_region: str) -> Any:
    return boto3.client("s3", region_name=aws_region)


def _get_max_upload_bytes() -> int:
    raw = os.getenv("MAX_UPLOAD_BYTES", "").strip()
    if not raw:
        return DEFAULT_MAX_UPLOAD_BYTES
    try:
        parsed = int(raw)
        return parsed if parsed > 0 else DEFAULT_MAX_UPLOAD_BYTES
    except ValueError:
        return DEFAULT_MAX_UPLOAD_BYTES


def _parse_json_body(event: Mapping[str, Any]) -> dict[str, Any]:
    raw_body = event.get("body")
    if raw_body is None or raw_body == "":
        raise ValueError("Request body is required.")
    if isinstance(raw_body, dict):
        return raw_body
    if not isinstance(raw_body, str):
        raise ValueError("Request body must be a JSON object.")
    if event.get("isBase64Encoded"):
        raw_body = base64.b64decode(raw_body).decode("utf-8")
    parsed = json.loads(raw_body)
    if not isinstance(parsed, dict):
        raise ValueError("Request body must be a JSON object.")
    return parsed


def handler(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    s3_client: Any = None,
    settings: Settings | None = None,
    max_upload_bytes: int | None = None,
) -> dict[str, Any]:
    """Validate image MIME type and byte size, returning a short-lived presigned PUT URL."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    try:
        body = _parse_json_body(event)
    except (ValueError, json.JSONDecodeError) as exc:
        return error_response(400, "INVALID_REQUEST", f"Invalid JSON request body: {exc}")

    raw_content_type = body.get("content_type")
    if not isinstance(raw_content_type, str) or not raw_content_type.strip():
        return error_response(
            400,
            "UNSUPPORTED_MEDIA_TYPE",
            "content_type is required and must be one of: image/jpeg, image/png, image/webp.",
        )

    content_type = raw_content_type.strip().lower()
    ext = ALLOWED_MIME_TO_EXT.get(content_type)
    if ext is None:
        return error_response(
            400,
            "UNSUPPORTED_MEDIA_TYPE",
            f"Unsupported image content_type '{content_type}'. Allowed types: image/jpeg, image/png, image/webp.",
        )

    raw_length = body.get("content_length")
    if isinstance(raw_length, bool) or not isinstance(raw_length, int) or raw_length <= 0:
        return error_response(
            400,
            "INVALID_CONTENT_LENGTH",
            "content_length must be a positive integer byte count.",
        )

    limit = max_upload_bytes if max_upload_bytes is not None else _get_max_upload_bytes()
    if raw_length > limit:
        return error_response(
            400,
            "FILE_TOO_LARGE",
            f"Image size {raw_length} bytes exceeds maximum allowed size of {limit} bytes.",
            details={"max_bytes": limit, "received_bytes": raw_length},
        )

    cfg = settings or Settings.from_env()
    if not cfg.photos_bucket:
        return error_response(500, "CONFIG_ERROR", "Photos S3 bucket is not configured.")

    upload_id = uuid.uuid4().hex
    upload_key = f"tmp/{user.user_id}/{upload_id}.{ext}"

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    upload_url = str(
        resolved_s3.generate_presigned_url(
            ClientMethod="put_object",
            Params={
                "Bucket": cfg.photos_bucket,
                "Key": upload_key,
                "ContentType": content_type,
                "ContentLength": raw_length,
            },
            ExpiresIn=PRESIGN_EXPIRES_SECONDS,
        )
    )

    return json_response(
        200,
        {
            "upload_url": upload_url,
            "upload_key": upload_key,
            "content_type": content_type,
            "expires_in": PRESIGN_EXPIRES_SECONDS,
            "max_bytes": limit,
        },
    )
