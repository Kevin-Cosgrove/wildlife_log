"""POST /regions/{region_id}/identify Lambda handler using Gemini Vision + RegionSpecies cross-reference."""

from __future__ import annotations

import base64
import json
import re
from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from services.gemini_client import (
    GeminiClientError,
    GeminiWildlifeClient,
    SpeciesCandidate,
)
from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

REGION_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
EXT_TO_MIME: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def _get_dynamodb_resource(aws_region: str) -> Any:
    return boto3.resource("dynamodb", region_name=aws_region)


def _get_s3_client(aws_region: str) -> Any:
    return boto3.client("s3", region_name=aws_region)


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


def _normalize_common_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", name.strip().lower()).strip()


def _infer_mime_type(upload_key: str, s3_content_type: str | None) -> str:
    if isinstance(s3_content_type, str):
        ct = s3_content_type.split(";")[0].strip().lower()
        if ct in ("image/jpeg", "image/png", "image/webp"):
            return ct
    lower_key = upload_key.lower()
    for ext, mime in EXT_TO_MIME.items():
        if lower_key.endswith(ext):
            return mime
    return "image/jpeg"


def _validate_user_tmp_key(upload_key: str, user_id: str) -> bool:
    expected_prefix = f"tmp/{user_id}/"
    if not upload_key.startswith(expected_prefix):
        return False
    remainder = upload_key[len(expected_prefix) :]
    if not remainder or "/" in remainder or ".." in remainder:
        return False
    return True


def _lookup_region_species_matches(
    ddb: Any,
    region_species_table_name: str,
    region_id: str,
    candidates: list[SpeciesCandidate],
) -> dict[str, dict[str, Any]]:
    """Cross-reference candidates against RegionSpecies by scientific_name with common_name fallback."""
    if not candidates:
        return {}

    unique_slugs = list(dict.fromkeys(c.scientific_name_slug for c in candidates))
    keys = [{"region_id": region_id, "scientific_name": slug} for slug in unique_slugs]

    matched_by_slug: dict[str, dict[str, Any]] = {}
    resp = ddb.batch_get_item(RequestItems={region_species_table_name: {"Keys": keys}})
    for item in resp.get("Responses", {}).get(region_species_table_name, []):
        sci = item.get("scientific_name")
        if isinstance(sci, str):
            matched_by_slug[sci] = item

    # Fallback: if any candidate missed exact binomial match, check normalized common_name in RegionSpecies.
    unmatched = [c for c in candidates if c.scientific_name_slug not in matched_by_slug]
    if unmatched:
        table = ddb.Table(region_species_table_name)
        all_items: list[dict[str, Any]] = []
        query_kwargs: dict[str, Any] = {
            "KeyConditionExpression": Key("region_id").eq(region_id),
        }
        while True:
            page = table.query(**query_kwargs)
            all_items.extend(page.get("Items", []))
            last_key = page.get("LastEvaluatedKey")
            if not last_key:
                break
            query_kwargs["ExclusiveStartKey"] = last_key

        by_common = {
            _normalize_common_name(str(item["common_name"])): item
            for item in all_items
            if isinstance(item.get("common_name"), str)
        }
        for cand in unmatched:
            fallback_item = by_common.get(_normalize_common_name(cand.common_name))
            if fallback_item is not None:
                matched_by_slug[cand.scientific_name_slug] = fallback_item

    return matched_by_slug


def _serialize_candidate(
    cand: SpeciesCandidate,
    catalog_match: dict[str, Any] | None,
) -> dict[str, Any]:
    if catalog_match is not None and not bool(catalog_match.get("is_bonus", False)):
        return {
            "common_name": str(catalog_match.get("common_name") or cand.common_name),
            "scientific_name": str(catalog_match["scientific_name"]),
            "scientific_display_name": str(
                catalog_match.get("scientific_display_name") or cand.scientific_display_name
            ),
            "confidence": round(float(cand.confidence), 4),
            "category": str(catalog_match.get("category") or cand.category),
            "habitat_type": str(catalog_match.get("habitat_type") or cand.habitat_type),
            "brief_distinguishing_note": cand.brief_distinguishing_note,
            "catalog_status": "seeded",
            "is_bonus": False,
            "dex_number": int(catalog_match["dex_number"]),
        }

    # Unlisted species (or already-discovered bonus species) -> Bonus Discovery slot
    return {
        "common_name": cand.common_name,
        "scientific_name": (
            str(catalog_match["scientific_name"])
            if catalog_match is not None
            else cand.scientific_name_slug
        ),
        "scientific_display_name": cand.scientific_display_name,
        "confidence": round(float(cand.confidence), 4),
        "category": cand.category,
        "habitat_type": cand.habitat_type,
        "brief_distinguishing_note": cand.brief_distinguishing_note,
        "catalog_status": "bonus",
        "is_bonus": True,
        "dex_number": None,
    }


def handler(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    gemini_client: GeminiWildlifeClient | None = None,
    ssm_client: Any = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Identify wildlife in an uploaded tmp photo and cross-reference the active region's catalog."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_region_id = path_params.get("region_id")
    if not isinstance(raw_region_id, str) or not REGION_ID_RE.match(raw_region_id.strip()):
        return error_response(400, "INVALID_REGION_ID", "A valid region_id path parameter is required.")
    region_id = raw_region_id.strip()

    try:
        body = _parse_json_body(event)
    except (ValueError, json.JSONDecodeError) as exc:
        return error_response(400, "INVALID_REQUEST", f"Invalid JSON request body: {exc}")

    raw_upload_key = body.get("upload_key")
    if not isinstance(raw_upload_key, str) or not raw_upload_key.strip():
        return error_response(400, "INVALID_UPLOAD_KEY", "upload_key is required.")
    upload_key = raw_upload_key.strip()

    if not _validate_user_tmp_key(upload_key, user.user_id):
        return error_response(
            403,
            "FORBIDDEN_UPLOAD_KEY",
            "upload_key does not belong to the authenticated user's temporary upload prefix.",
        )

    cfg = settings or Settings.from_env()
    if not cfg.photos_bucket or not cfg.region_species_table or not cfg.regions_table:
        return error_response(500, "CONFIG_ERROR", "Identify handler resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    region_item = ddb.Table(cfg.regions_table).get_item(Key={"region_id": region_id}).get("Item")
    if not isinstance(region_item, dict) or not bool(region_item.get("is_active", False)):
        return error_response(404, "REGION_NOT_FOUND", f"Active region '{region_id}' was not found.")
    region_display_name = str(region_item.get("display_name") or region_id)

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    try:
        obj = resolved_s3.get_object(Bucket=cfg.photos_bucket, Key=upload_key)
        image_bytes = obj["Body"].read()
        mime_type = _infer_mime_type(upload_key, obj.get("ContentType"))
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "NotFound"):
            return error_response(
                404,
                "UPLOAD_NOT_FOUND",
                "Uploaded photo was not found or has expired. Please upload the photo again.",
            )
        return error_response(502, "STORAGE_ERROR", "Unable to read uploaded photo from storage.")

    try:
        ai_client = gemini_client or GeminiWildlifeClient.from_settings(cfg, ssm_client=ssm_client)
        id_result = ai_client.identify_wildlife_image(
            image_bytes=image_bytes,
            mime_type=mime_type,
            region_display_name=region_display_name,
            region_id=region_id,
        )
    except GeminiClientError as exc:
        return error_response(
            503,
            "IDENTIFICATION_UNAVAILABLE",
            f"Wildlife identification service is temporarily unavailable: {exc}",
        )

    if not id_result.valid_in_region:
        return json_response(
            200,
            {
                "region_id": region_id,
                "region_display_name": region_display_name,
                "upload_key": upload_key,
                "is_wildlife": id_result.is_wildlife,
                "valid_in_region": False,
                "rejection_reason": id_result.rejection_reason,
                "top_match": None,
                "runner_ups": [],
                "candidates": [],
            },
        )

    matches = _lookup_region_species_matches(
        ddb,
        cfg.region_species_table,
        region_id,
        id_result.candidates,
    )
    serialized = [
        _serialize_candidate(cand, matches.get(cand.scientific_name_slug))
        for cand in id_result.candidates
    ]

    return json_response(
        200,
        {
            "region_id": region_id,
            "region_display_name": region_display_name,
            "upload_key": upload_key,
            "is_wildlife": True,
            "valid_in_region": True,
            "rejection_reason": None,
            "top_match": serialized[0],
            "runner_ups": serialized[1:],
            "candidates": serialized,
        },
    )
