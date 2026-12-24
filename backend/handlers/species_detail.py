"""Species detail and trophy photo Lambda handler.

Handles:
- GET /regions/{region_id}/species/{scientific_name}
- PUT /regions/{region_id}/unlocks/{scientific_name}/trophy
"""

from __future__ import annotations

import base64
import json
import re
from datetime import datetime, timezone
from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Key

from services.gemini_client import format_scientific_display_name, normalize_scientific_name
from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

REGION_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
PHOTO_URL_EXPIRES_SECONDS = 900  # 15 minutes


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


def _presign_get_url(s3_client: Any, bucket: str, key: str | None) -> str | None:
    if not key or not bucket:
        return None
    return str(
        s3_client.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket, "Key": key},
            ExpiresIn=PHOTO_URL_EXPIRES_SECONDS,
        )
    )


def _query_user_species_sightings(
    table: Any,
    user_id: str,
    region_id: str,
    scientific_slug: str,
) -> list[dict[str, Any]]:
    user_species_key = f"{user_id}#{region_id}#{scientific_slug}"
    items: list[dict[str, Any]] = []
    query_kwargs: dict[str, Any] = {
        "IndexName": "by-user-species",
        "KeyConditionExpression": Key("user_species_key").eq(user_species_key),
        "ScanIndexForward": False,
    }
    while True:
        resp = table.query(**query_kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        query_kwargs["ExclusiveStartKey"] = last_key
    items.sort(key=lambda s: str(s.get("observed_at", "")), reverse=True)
    return items


def get_species_detail(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Handle GET /regions/{region_id}/species/{scientific_name} with strict spoiler protection."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_region_id = path_params.get("region_id")
    raw_sci = path_params.get("scientific_name")
    if not isinstance(raw_region_id, str) or not REGION_ID_RE.match(raw_region_id.strip()):
        return error_response(400, "INVALID_REGION_ID", "A valid region_id path parameter is required.")
    if not isinstance(raw_sci, str) or not raw_sci.strip():
        return error_response(400, "INVALID_SPECIES", "scientific_name path parameter is required.")

    region_id = raw_region_id.strip()
    scientific_slug = normalize_scientific_name(raw_sci)
    if not scientific_slug:
        return error_response(400, "INVALID_SPECIES", "scientific_name path parameter is invalid.")

    cfg = settings or Settings.from_env()
    if (
        not cfg.species_table
        or not cfg.region_species_table
        or not cfg.user_unlocks_table
        or not cfg.user_sightings_table
        or not cfg.photos_bucket
    ):
        return error_response(500, "CONFIG_ERROR", "Species detail resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    user_unlocks_table = ddb.Table(cfg.user_unlocks_table)

    # Strict spoiler protection: verify unlock BEFORE revealing any catalog or global species facts.
    user_region_key = f"{user.user_id}#{region_id}"
    unlock_item = user_unlocks_table.get_item(
        Key={"user_region_key": user_region_key, "scientific_name": scientific_slug}
    ).get("Item")
    if not isinstance(unlock_item, dict):
        return error_response(
            403,
            "SPECIES_LOCKED",
            "Log a sighting of this wildlife species to unlock its Wildlife Dex profile.",
        )

    species_item = (
        ddb.Table(cfg.species_table).get_item(Key={"scientific_name": scientific_slug}).get("Item") or {}
    )
    region_species_item = (
        ddb.Table(cfg.region_species_table)
        .get_item(Key={"region_id": region_id, "scientific_name": scientific_slug})
        .get("Item")
        or {}
    )
    sightings_items = _query_user_species_sightings(
        ddb.Table(cfg.user_sightings_table),
        user.user_id,
        region_id,
        scientific_slug,
    )

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    trophy_photo_key = str(unlock_item.get("trophy_photo_key") or "")
    trophy_sighting_id = str(unlock_item.get("trophy_sighting_id") or "")
    trophy_photo_url = _presign_get_url(resolved_s3, cfg.photos_bucket, trophy_photo_key)

    serialized_sightings: list[dict[str, Any]] = []
    for item in sightings_items:
        p_key = str(item.get("photo_key") or "")
        t_key = str(item.get("thumbnail_key") or "")
        s_id = str(item["sighting_id"])
        serialized_sightings.append(
            {
                "sighting_id": s_id,
                "region_id": str(item["region_id"]),
                "scientific_name": str(item["scientific_name"]),
                "observed_at": str(item["observed_at"]),
                "photo_key": p_key,
                "thumbnail_key": t_key,
                "photo_url": _presign_get_url(resolved_s3, cfg.photos_bucket, p_key),
                "thumbnail_url": _presign_get_url(resolved_s3, cfg.photos_bucket, t_key),
                "location_label": item.get("location_label"),
                "lat": float(item["lat"]) if item.get("lat") is not None else None,
                "lng": float(item["lng"]) if item.get("lng") is not None else None,
                "notes": item.get("notes") or "",
                "is_trophy": (
                    (bool(trophy_sighting_id) and s_id == trophy_sighting_id)
                    or (bool(trophy_photo_key) and p_key == trophy_photo_key)
                ),
                "created_at": str(item.get("created_at") or item["observed_at"]),
                "updated_at": str(item.get("updated_at") or item["observed_at"]),
            }
        )

    species_profile = {
        "region_id": region_id,
        "dex_number": int(region_species_item.get("dex_number", 0)),
        "is_bonus": bool(region_species_item.get("is_bonus", False)),
        "scientific_name": scientific_slug,
        "scientific_display_name": str(
            species_item.get("scientific_display_name")
            or region_species_item.get("scientific_display_name")
            or format_scientific_display_name(scientific_slug)
        ),
        "common_name": str(
            region_species_item.get("common_name")
            or species_item.get("common_name")
            or format_scientific_display_name(scientific_slug)
        ),
        "category": str(region_species_item.get("category") or "fish"),
        "habitat_type": str(region_species_item.get("habitat_type") or "water"),
        "native_status": str(region_species_item.get("native_status") or "native"),
        "size_summary": str(species_item.get("size_summary") or ""),
        "weight_summary": str(species_item.get("weight_summary") or ""),
        "blurb": str(species_item.get("blurb") or ""),
        "safety_note": str(species_item.get("safety_note") or ""),
        "is_venomous_or_hazardous": bool(species_item.get("is_venomous_or_hazardous", False)),
        "citations": list(species_item.get("citations") or []),
        "regional_habitat": str(region_species_item.get("regional_habitat") or ""),
        "regulation_note": str(region_species_item.get("regulation_note") or ""),
        "trophy_photo_url": trophy_photo_url,
    }

    return json_response(
        200,
        {
            "region_id": region_id,
            "species": species_profile,
            "unlock": {
                "region_id": region_id,
                "scientific_name": scientific_slug,
                "sighting_count": int(unlock_item.get("sighting_count", len(serialized_sightings))),
                "unlocked_at": unlock_item.get("unlocked_at"),
                "first_seen_at": unlock_item.get("first_seen_at"),
                "last_seen_at": unlock_item.get("last_seen_at"),
                "trophy_photo_key": trophy_photo_key or None,
                "trophy_photo_url": trophy_photo_url,
                "trophy_sighting_id": trophy_sighting_id or None,
            },
            "sightings": serialized_sightings,
        },
    )


def set_trophy_photo(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Handle PUT /regions/{region_id}/unlocks/{scientific_name}/trophy."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_region_id = path_params.get("region_id")
    raw_sci = path_params.get("scientific_name")
    if not isinstance(raw_region_id, str) or not REGION_ID_RE.match(raw_region_id.strip()):
        return error_response(400, "INVALID_REGION_ID", "A valid region_id path parameter is required.")
    if not isinstance(raw_sci, str) or not raw_sci.strip():
        return error_response(400, "INVALID_SPECIES", "scientific_name path parameter is required.")

    region_id = raw_region_id.strip()
    scientific_slug = normalize_scientific_name(raw_sci)
    if not scientific_slug:
        return error_response(400, "INVALID_SPECIES", "scientific_name path parameter is invalid.")

    try:
        body = _parse_json_body(event)
    except (ValueError, json.JSONDecodeError) as exc:
        return error_response(400, "INVALID_REQUEST", f"Invalid JSON request body: {exc}")

    raw_sighting_id = body.get("sighting_id")
    if not isinstance(raw_sighting_id, str) or not raw_sighting_id.strip():
        return error_response(400, "INVALID_SIGHTING_ID", "sighting_id is required.")
    sighting_id = raw_sighting_id.strip()

    cfg = settings or Settings.from_env()
    if not cfg.user_unlocks_table or not cfg.user_sightings_table or not cfg.photos_bucket:
        return error_response(500, "CONFIG_ERROR", "Trophy photo resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    user_unlocks_table = ddb.Table(cfg.user_unlocks_table)
    user_sightings_table = ddb.Table(cfg.user_sightings_table)

    user_region_key = f"{user.user_id}#{region_id}"
    unlock_item = user_unlocks_table.get_item(
        Key={"user_region_key": user_region_key, "scientific_name": scientific_slug}
    ).get("Item")
    if not isinstance(unlock_item, dict):
        return error_response(403, "SPECIES_LOCKED", "This species is not unlocked for your account.")

    sighting_item = user_sightings_table.get_item(
        Key={"user_id": user.user_id, "sighting_id": sighting_id}
    ).get("Item")
    if not isinstance(sighting_item, dict):
        return error_response(404, "SIGHTING_NOT_FOUND", "Sighting not found.")

    if (
        str(sighting_item.get("region_id")) != region_id
        or str(sighting_item.get("scientific_name")) != scientific_slug
    ):
        return error_response(
            400,
            "SIGHTING_MISMATCH",
            "Selected sighting does not belong to this region and species.",
        )

    new_trophy_key = str(sighting_item["photo_key"])
    timestamp = now_iso or datetime.now(timezone.utc).isoformat()
    user_unlocks_table.update_item(
        Key={"user_region_key": user_region_key, "scientific_name": scientific_slug},
        UpdateExpression=(
            "SET trophy_photo_key = :photo_key, "
            "trophy_sighting_id = :sighting_id, "
            "updated_at = :updated_at"
        ),
        ExpressionAttributeValues={
            ":photo_key": new_trophy_key,
            ":sighting_id": sighting_id,
            ":updated_at": timestamp,
        },
    )

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    return json_response(
        200,
        {
            "region_id": region_id,
            "scientific_name": scientific_slug,
            "trophy_sighting_id": sighting_id,
            "trophy_photo_key": new_trophy_key,
            "trophy_photo_url": _presign_get_url(resolved_s3, cfg.photos_bucket, new_trophy_key),
        },
    )


def handler(
    event: Mapping[str, Any],
    context: Any = None,
    **kwargs: Any,
) -> dict[str, Any]:
    """Primary Lambda entrypoint for species detail (GET) and trophy photo (PUT)."""
    http_method = str(
        ((event.get("requestContext") or {}).get("http") or {}).get("method")
        or event.get("httpMethod")
        or "GET"
    ).upper()
    if http_method == "GET":
        return get_species_detail(event, context, **kwargs)
    if http_method == "PUT":
        return set_trophy_photo(event, context, **kwargs)
    return error_response(405, "METHOD_NOT_ALLOWED", f"Unsupported method: {http_method}")
