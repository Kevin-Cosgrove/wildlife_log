"""GET /regions/{region_id}/sightings/map Lambda handler.

Returns only the authenticated user's geo-tagged sightings for the requested
region, enriched with regional species metadata and short-lived presigned
thumbnail URLs. GPS coordinates are never written to server logs.
"""

from __future__ import annotations

import logging
import math
import re
from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Key

from services.gemini_client import format_scientific_display_name
from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

logger = logging.getLogger(__name__)

REGION_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
THUMBNAIL_URL_EXPIRES_SECONDS = 900  # 15 minutes
BATCH_GET_MAX_KEYS = 100


def _get_dynamodb_resource(aws_region: str) -> Any:
    return boto3.resource("dynamodb", region_name=aws_region)


def _get_s3_client(aws_region: str) -> Any:
    return boto3.client("s3", region_name=aws_region)


def _presign_get_url(s3_client: Any, bucket: str, key: str | None) -> str | None:
    if not key or not bucket or s3_client is None:
        return None
    return str(
        s3_client.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket, "Key": key},
            ExpiresIn=THUMBNAIL_URL_EXPIRES_SECONDS,
        )
    )


def _extract_valid_coordinates(item: Mapping[str, Any]) -> tuple[float, float] | None:
    raw_lat = item.get("lat")
    raw_lng = item.get("lng")
    if raw_lat is None or raw_lng is None:
        return None
    if isinstance(raw_lat, bool) or isinstance(raw_lng, bool):
        return None
    try:
        lat = float(raw_lat)
        lng = float(raw_lng)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(lat) and math.isfinite(lng)):
        return None
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
        return None
    return lat, lng


def _query_user_region_sightings(
    user_sightings_table: Any,
    user_id: str,
    region_id: str,
) -> list[dict[str, Any]]:
    user_region_key = f"{user_id}#{region_id}"
    items: list[dict[str, Any]] = []
    query_kwargs: dict[str, Any] = {
        "IndexName": "by-user-region",
        "KeyConditionExpression": Key("user_region_key").eq(user_region_key),
        "ScanIndexForward": False,
    }
    while True:
        resp = user_sightings_table.query(**query_kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        query_kwargs["ExclusiveStartKey"] = last_key
    return items


def _batch_fetch_region_species(
    ddb: Any,
    region_species_table_name: str,
    region_id: str,
    scientific_names: list[str],
) -> dict[str, dict[str, Any]]:
    if not scientific_names:
        return {}

    unique_slugs = list(dict.fromkeys(scientific_names))
    species_by_slug: dict[str, dict[str, Any]] = {}

    for start in range(0, len(unique_slugs), BATCH_GET_MAX_KEYS):
        chunk = unique_slugs[start : start + BATCH_GET_MAX_KEYS]
        pending: dict[str, Any] = {
            region_species_table_name: {
                "Keys": [{"region_id": region_id, "scientific_name": slug} for slug in chunk]
            }
        }
        while pending:
            resp = ddb.batch_get_item(RequestItems=pending)
            for item in resp.get("Responses", {}).get(region_species_table_name, []):
                sci = item.get("scientific_name")
                if isinstance(sci, str):
                    species_by_slug[sci] = item
            unprocessed = resp.get("UnprocessedKeys") or {}
            pending = unprocessed if unprocessed.get(region_species_table_name, {}).get("Keys") else {}

    return species_by_slug


def _serialize_region_meta(item: Mapping[str, Any]) -> dict[str, Any]:
    bounds = item.get("bounds") or {}
    return {
        "region_id": str(item["region_id"]),
        "display_name": str(item.get("display_name", item["region_id"])),
        "center_lat": item.get("center_lat"),
        "center_lng": item.get("center_lng"),
        "default_zoom": item.get("default_zoom", 10),
        "bounds": {
            "north": bounds.get("north"),
            "south": bounds.get("south"),
            "east": bounds.get("east"),
            "west": bounds.get("west"),
        },
        "is_active": bool(item.get("is_active", True)),
    }


def handler(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Handle GET /regions/{region_id}/sightings/map for the authenticated user."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_region_id = path_params.get("region_id")
    if not isinstance(raw_region_id, str) or not REGION_ID_RE.match(raw_region_id.strip()):
        return error_response(400, "INVALID_REGION_ID", "A valid region_id path parameter is required.")
    region_id = raw_region_id.strip()

    cfg = settings or Settings.from_env()
    if not cfg.user_sightings_table or not cfg.region_species_table or not cfg.photos_bucket:
        return error_response(500, "CONFIG_ERROR", "Sightings map handler resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)

    region_item: dict[str, Any] | None = None
    if cfg.regions_table:
        fetched_region = ddb.Table(cfg.regions_table).get_item(Key={"region_id": region_id}).get("Item")
        if not isinstance(fetched_region, dict) or not bool(fetched_region.get("is_active", False)):
            return error_response(404, "REGION_NOT_FOUND", f"Active region '{region_id}' was not found.")
        region_item = fetched_region

    user_sightings_table = ddb.Table(cfg.user_sightings_table)
    raw_sightings = _query_user_region_sightings(user_sightings_table, user.user_id, region_id)

    geo_sightings: list[tuple[dict[str, Any], float, float]] = []
    for item in raw_sightings:
        # Defense-in-depth user isolation check in addition to GSI partition key scoping.
        if str(item.get("user_id", "")) != user.user_id:
            continue
        coords = _extract_valid_coordinates(item)
        if coords is None:
            continue
        geo_sightings.append((item, coords[0], coords[1]))

    geo_sightings.sort(key=lambda pair: str(pair[0].get("observed_at", "")), reverse=True)

    species_meta = _batch_fetch_region_species(
        ddb,
        cfg.region_species_table,
        region_id,
        [str(item["scientific_name"]) for item, _, _ in geo_sightings if item.get("scientific_name")],
    )

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)

    serialized_sightings: list[dict[str, Any]] = []
    for item, lat, lng in geo_sightings:
        sci_slug = str(item["scientific_name"])
        sp = species_meta.get(sci_slug) or {}
        thumb_key = str(item.get("thumbnail_key") or item.get("photo_key") or "")
        thumbnail_url = _presign_get_url(resolved_s3, cfg.photos_bucket, thumb_key)

        scientific_display = str(
            sp.get("scientific_display_name") or format_scientific_display_name(sci_slug)
        )
        common_name = str(sp.get("common_name") or scientific_display)

        serialized_sightings.append(
            {
                "sighting_id": str(item["sighting_id"]),
                "region_id": region_id,
                "scientific_name": sci_slug,
                "scientific_display_name": scientific_display,
                "common_name": common_name,
                "dex_number": int(sp.get("dex_number", 0)),
                "is_bonus": bool(sp.get("is_bonus", False)),
                "category": str(sp.get("category") or "fish"),
                "habitat_type": str(sp.get("habitat_type") or "water"),
                "observed_at": str(item["observed_at"]),
                "location_label": item.get("location_label"),
                "lat": lat,
                "lng": lng,
                "notes": str(item.get("notes") or ""),
                "thumbnail_url": thumbnail_url,
            }
        )

    # Privacy guardrail: never log lat/lng coordinates or location labels.
    logger.info(
        "sightings_map_fetched region_id=%s sighting_count=%d",
        region_id,
        len(serialized_sightings),
    )

    response_body: dict[str, Any] = {
        "region_id": region_id,
        "count": len(serialized_sightings),
        "sightings": serialized_sightings,
    }
    if region_item is not None:
        response_body["region"] = _serialize_region_meta(region_item)

    return json_response(200, response_body)
