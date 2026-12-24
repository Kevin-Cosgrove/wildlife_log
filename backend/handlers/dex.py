"""GET /regions/{region_id}/dex Lambda handler with strict server-side spoiler stripping."""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Key

from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

REGION_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
TROPHY_URL_EXPIRES_SECONDS = 900  # 15 minutes
CATEGORIES = ("fish", "reptile_amphibian", "mammal", "bird", "invertebrate")


def _get_dynamodb_resource(aws_region: str) -> Any:
    return boto3.resource("dynamodb", region_name=aws_region)


def _get_s3_client(aws_region: str) -> Any:
    return boto3.client("s3", region_name=aws_region)


def _query_all(table: Any, **kwargs: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    query_kwargs = dict(kwargs)
    while True:
        resp = table.query(**query_kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        query_kwargs["ExclusiveStartKey"] = last_key
    return items


def _fetch_region(table: Any, region_id: str) -> dict[str, Any] | None:
    resp = table.get_item(Key={"region_id": region_id})
    item = resp.get("Item")
    return item if isinstance(item, dict) else None


def _fetch_region_species(table: Any, region_id: str) -> list[dict[str, Any]]:
    return _query_all(
        table,
        IndexName="by-dex-number",
        KeyConditionExpression=Key("region_id").eq(region_id),
        ScanIndexForward=True,
    )


def _fetch_user_unlocks(table: Any, user_id: str, region_id: str) -> list[dict[str, Any]]:
    user_region_key = f"{user_id}#{region_id}"
    return _query_all(
        table,
        KeyConditionExpression=Key("user_region_key").eq(user_region_key),
    )


def _presign_trophy_url(s3_client: Any, bucket: str, key: str | None) -> str | None:
    if not key or not bucket:
        return None
    return str(
        s3_client.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket, "Key": key},
            ExpiresIn=TROPHY_URL_EXPIRES_SECONDS,
        )
    )


def _serialize_region_meta(item: Mapping[str, Any]) -> dict[str, Any]:
    bounds = item.get("bounds") or {}
    return {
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


def handler(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Return regional Pokédex entries merged with the authenticated user's unlocks.

    For locked entries, all identifying attributes (common_name, scientific_name,
    scientific_display_name, photos, descriptions) are strictly omitted from the payload.
    Other users' unowned bonus discoveries (`is_bonus == True`) are excluded entirely.
    """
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
    if not cfg.region_species_table or not cfg.user_unlocks_table:
        return error_response(500, "CONFIG_ERROR", "Dex DynamoDB tables are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    region_species_table = ddb.Table(cfg.region_species_table)
    user_unlocks_table = ddb.Table(cfg.user_unlocks_table)
    regions_table = ddb.Table(cfg.regions_table) if cfg.regions_table else None

    with ThreadPoolExecutor(max_workers=3) as pool:
        species_future = pool.submit(_fetch_region_species, region_species_table, region_id)
        unlocks_future = pool.submit(_fetch_user_unlocks, user_unlocks_table, user.user_id, region_id)
        region_future = (
            pool.submit(_fetch_region, regions_table, region_id)
            if regions_table is not None
            else None
        )

        region_species_items = species_future.result()
        user_unlock_items = unlocks_future.result()
        region_item = region_future.result() if region_future is not None else None

    if regions_table is not None and (region_item is None or not bool(region_item.get("is_active", False))):
        return error_response(404, "REGION_NOT_FOUND", f"Active region '{region_id}' was not found.")

    unlocks_by_species: dict[str, dict[str, Any]] = {
        str(item["scientific_name"]): item
        for item in user_unlock_items
        if isinstance(item.get("scientific_name"), str)
    }

    resolved_s3 = s3_client if s3_client is not None else (
        _get_s3_client(cfg.aws_region) if cfg.photos_bucket else None
    )

    entries: list[dict[str, Any]] = []
    total_seeded = 0
    unlocked_seeded = 0
    bonus_unlocked = 0

    habitats_summary: dict[str, dict[str, int]] = {
        "land": {"total": 0, "unlocked": 0},
        "water": {"total": 0, "unlocked": 0},
    }
    categories_summary: dict[str, dict[str, int]] = {
        cat: {"total": 0, "unlocked": 0} for cat in CATEGORIES
    }

    for sp in region_species_items:
        sci_slug = str(sp["scientific_name"])
        is_bonus = bool(sp.get("is_bonus", False))
        category = str(sp["category"])
        habitat_type = str(sp["habitat_type"])
        dex_number = int(sp["dex_number"])

        unlock = unlocks_by_species.get(sci_slug)

        if unlock is None:
            # Exclude other users' bonus discoveries so they remain personal surprises.
            if is_bonus:
                continue

            total_seeded += 1
            if habitat_type in ("land", "both"):
                habitats_summary["land"]["total"] += 1
            if habitat_type in ("water", "both"):
                habitats_summary["water"]["total"] += 1
            if category in categories_summary:
                categories_summary[category]["total"] += 1

            # Strict server-side spoiler stripping: emit ONLY non-identifying slot metadata.
            entries.append(
                {
                    "dex_number": dex_number,
                    "locked": True,
                    "category": category,
                    "habitat_type": habitat_type,
                    "is_bonus": False,
                }
            )
            continue

        if is_bonus:
            bonus_unlocked += 1
        else:
            total_seeded += 1
            unlocked_seeded += 1
            if habitat_type in ("land", "both"):
                habitats_summary["land"]["total"] += 1
                habitats_summary["land"]["unlocked"] += 1
            if habitat_type in ("water", "both"):
                habitats_summary["water"]["total"] += 1
                habitats_summary["water"]["unlocked"] += 1
            if category in categories_summary:
                categories_summary[category]["total"] += 1
                categories_summary[category]["unlocked"] += 1

        trophy_key = unlock.get("trophy_photo_key")
        trophy_url = (
            _presign_trophy_url(resolved_s3, cfg.photos_bucket, str(trophy_key))
            if trophy_key and resolved_s3 is not None
            else None
        )

        scientific_display = sp.get("scientific_display_name") or (
            sci_slug.replace("-", " ").capitalize()
        )
        unlocked_entry: dict[str, Any] = {
            "dex_number": dex_number,
            "locked": False,
            "scientific_name": sci_slug,
            "scientific_display_name": str(scientific_display),
            "common_name": str(sp["common_name"]),
            "category": category,
            "habitat_type": habitat_type,
            "native_status": str(sp.get("native_status", "native")),
            "sighting_count": int(unlock.get("sighting_count", 1)),
            "is_bonus": is_bonus,
            "trophy_photo_url": trophy_url,
        }
        if unlock.get("unlocked_at"):
            unlocked_entry["unlocked_at"] = str(unlock["unlocked_at"])

        entries.append(unlocked_entry)

    # Ensure deterministic ordering: seeded entries by dex_number, bonus entries after seeded.
    entries.sort(key=lambda e: (1 if e["is_bonus"] else 0, e["dex_number"]))

    response_body: dict[str, Any] = {
        "region_id": region_id,
        "summary": {
            "total_seeded": total_seeded,
            "unlocked_seeded": unlocked_seeded,
            "bonus_unlocked": bonus_unlocked,
            "total_unlocked": unlocked_seeded + bonus_unlocked,
            "habitats": habitats_summary,
            "categories": categories_summary,
        },
        "entries": entries,
    }
    if region_item is not None:
        response_body["region"] = _serialize_region_meta(region_item)

    return json_response(200, response_body)
