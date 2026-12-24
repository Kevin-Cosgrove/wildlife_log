"""GET /regions Lambda handler returning active wildlife regions."""

from __future__ import annotations

from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Attr

from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

DEFAULT_REGION_ID = "swfl"


def _get_dynamodb_resource(aws_region: str) -> Any:
    return boto3.resource("dynamodb", region_name=aws_region)


def _scan_active_regions(table: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    scan_kwargs: dict[str, Any] = {
        "FilterExpression": Attr("is_active").eq(True),
    }

    while True:
        resp = table.scan(**scan_kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        scan_kwargs["ExclusiveStartKey"] = last_key

    return items


def _serialize_region(item: Mapping[str, Any]) -> dict[str, Any]:
    bounds = item.get("bounds") or {}
    payload: dict[str, Any] = {
        "region_id": str(item["region_id"]),
        "display_name": str(item.get("display_name", item["region_id"])),
        "center_lat": item.get("center_lat"),
        "center_lng": item.get("center_lng"),
        "default_zoom": item.get("default_zoom", 9),
        "bounds": {
            "north": bounds.get("north"),
            "south": bounds.get("south"),
            "east": bounds.get("east"),
            "west": bounds.get("west"),
        },
        "is_active": bool(item.get("is_active", True)),
    }
    if "seeded_species_count" in item:
        payload["seeded_species_count"] = item["seeded_species_count"]
    return payload


def _region_sort_key(region: Mapping[str, Any]) -> tuple[int, str, str]:
    rid = str(region["region_id"])
    return (0 if rid == DEFAULT_REGION_ID else 1, str(region["display_name"]).lower(), rid)


def handler(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Return active regions ordered with `swfl` prioritized first."""
    try:
        extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    cfg = settings or Settings.from_env()
    if not cfg.regions_table:
        return error_response(500, "CONFIG_ERROR", "Regions table is not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    table = ddb.Table(cfg.regions_table)

    raw_items = _scan_active_regions(table)
    regions = sorted((_serialize_region(item) for item in raw_items), key=_region_sort_key)

    default_region_id: str | None = None
    if any(r["region_id"] == DEFAULT_REGION_ID for r in regions):
        default_region_id = DEFAULT_REGION_ID
    elif regions:
        default_region_id = regions[0]["region_id"]

    return json_response(
        200,
        {
            "regions": regions,
            "default_region_id": default_region_id,
        },
    )
