"""Sightings Lambda handler: POST /regions/{region_id}/sightings (and PATCH/DELETE in Task 4.2)."""

from __future__ import annotations

import base64
import io
import json
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Mapping

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError
from PIL import Image, ImageOps, UnidentifiedImageError

from services.enrichment import EnrichmentError, ensure_species_enriched
from services.gemini_client import (
    GeminiClientError,
    GeminiWildlifeClient,
    format_scientific_display_name,
    normalize_scientific_name,
)
from shared.auth import AuthenticationError, extract_user
from shared.config import Settings
from shared.responses import error_response, json_response

REGION_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
VALID_CATEGORIES = frozenset({"fish", "reptile_amphibian", "mammal", "bird", "invertebrate"})
VALID_HABITATS = frozenset({"land", "water", "both"})
PHOTO_URL_EXPIRES_SECONDS = 900  # 15 minutes
THUMBNAIL_MAX_EDGE = 480
BONUS_DEX_BASE = 1000  # First bonus discovery becomes 1001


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


def _validate_user_tmp_key(upload_key: str, user_id: str) -> bool:
    expected_prefix = f"tmp/{user_id}/"
    if not upload_key.startswith(expected_prefix):
        return False
    remainder = upload_key[len(expected_prefix) :]
    if not remainder or "/" in remainder or ".." in remainder:
        return False
    return True


def _normalize_iso_timestamp(raw: Any, fallback_iso: str) -> str:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return fallback_iso
    if not isinstance(raw, str):
        raise ValueError("observed_at must be an ISO-8601 timestamp string.")
    cleaned = raw.strip()
    parse_target = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
    dt = datetime.fromisoformat(parse_target)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _parse_optional_coordinates(body: Mapping[str, Any]) -> tuple[Decimal | None, Decimal | None]:
    raw_lat = body.get("lat")
    raw_lng = body.get("lng")
    if raw_lat is None and raw_lng is None:
        return None, None
    if raw_lat is None or raw_lng is None:
        raise ValueError("Both lat and lng must be provided together.")
    if isinstance(raw_lat, bool) or isinstance(raw_lng, bool):
        raise ValueError("lat and lng must be numeric.")
    try:
        lat_val = float(raw_lat)
        lng_val = float(raw_lng)
    except (TypeError, ValueError) as exc:
        raise ValueError("lat and lng must be numeric.") from exc
    if not (-90.0 <= lat_val <= 90.0) or not (-180.0 <= lng_val <= 180.0):
        raise ValueError("lat must be in [-90, 90] and lng must be in [-180, 180].")
    return Decimal(str(round(lat_val, 6))), Decimal(str(round(lng_val, 6)))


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


def _generate_thumbnail_jpeg(image_bytes: bytes, max_edge: int = THUMBNAIL_MAX_EDGE) -> bytes:
    """Decode uploaded image with Pillow, apply EXIF transpose, resize to max_edge, and encode JPEG."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        transposed = ImageOps.exif_transpose(img)
        rgb = transposed.convert("RGB")
        rgb.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        rgb.save(out, format="JPEG", quality=82, optimize=True)
        return out.getvalue()


def _allocate_bonus_dex_number(regions_table: Any, region_id: str) -> int:
    """Atomically increment and return the next regional bonus dex number (starting at 1001)."""
    resp = regions_table.update_item(
        Key={"region_id": region_id},
        UpdateExpression="SET next_bonus_dex_number = if_not_exists(next_bonus_dex_number, :base) + :one",
        ExpressionAttributeValues={
            ":base": BONUS_DEX_BASE,
            ":one": 1,
        },
        ReturnValues="UPDATED_NEW",
    )
    return int(resp["Attributes"]["next_bonus_dex_number"])


def _find_region_species(
    region_species_table: Any,
    region_id: str,
    scientific_slug: str,
    common_name: str | None = None,
) -> dict[str, Any] | None:
    resp = region_species_table.get_item(
        Key={"region_id": region_id, "scientific_name": scientific_slug}
    )
    item = resp.get("Item")
    if isinstance(item, dict):
        return item

    if common_name:
        normalized_target = re.sub(r"[^a-z0-9]+", " ", common_name.strip().lower()).strip()
        query_kwargs: dict[str, Any] = {
            "KeyConditionExpression": Key("region_id").eq(region_id),
        }
        while True:
            page = region_species_table.query(**query_kwargs)
            for candidate in page.get("Items", []):
                cand_common = candidate.get("common_name")
                if isinstance(cand_common, str):
                    if re.sub(r"[^a-z0-9]+", " ", cand_common.strip().lower()).strip() == normalized_target:
                        return candidate
            last_key = page.get("LastEvaluatedKey")
            if not last_key:
                break
            query_kwargs["ExclusiveStartKey"] = last_key
    return None


def _serialize_sighting(
    item: Mapping[str, Any],
    *,
    s3_client: Any,
    bucket: str,
) -> dict[str, Any]:
    photo_key = str(item.get("photo_key") or "")
    thumb_key = str(item.get("thumbnail_key") or "")
    serialized: dict[str, Any] = {
        "sighting_id": str(item["sighting_id"]),
        "region_id": str(item["region_id"]),
        "scientific_name": str(item["scientific_name"]),
        "observed_at": str(item["observed_at"]),
        "photo_key": photo_key,
        "thumbnail_key": thumb_key,
        "photo_url": _presign_get_url(s3_client, bucket, photo_key),
        "thumbnail_url": _presign_get_url(s3_client, bucket, thumb_key),
        "location_label": item.get("location_label"),
        "lat": float(item["lat"]) if item.get("lat") is not None else None,
        "lng": float(item["lng"]) if item.get("lng") is not None else None,
        "notes": item.get("notes") or "",
        "created_at": str(item.get("created_at") or item["observed_at"]),
        "updated_at": str(item.get("updated_at") or item["observed_at"]),
    }
    return serialized


def _build_species_profile(
    *,
    region_species_item: Mapping[str, Any],
    global_record: Mapping[str, Any],
    regional_enrichment: Mapping[str, Any],
    trophy_photo_url: str | None,
) -> dict[str, Any]:
    sci_slug = str(region_species_item["scientific_name"])
    return {
        "region_id": str(region_species_item["region_id"]),
        "dex_number": int(region_species_item["dex_number"]),
        "is_bonus": bool(region_species_item.get("is_bonus", False)),
        "scientific_name": sci_slug,
        "scientific_display_name": str(
            global_record.get("scientific_display_name")
            or region_species_item.get("scientific_display_name")
            or format_scientific_display_name(sci_slug)
        ),
        "common_name": str(
            region_species_item.get("common_name") or global_record.get("common_name") or sci_slug
        ),
        "category": str(region_species_item["category"]),
        "habitat_type": str(region_species_item["habitat_type"]),
        "native_status": str(
            regional_enrichment.get("native_status")
            or region_species_item.get("native_status")
            or "native"
        ),
        "size_summary": str(global_record.get("size_summary") or ""),
        "weight_summary": str(global_record.get("weight_summary") or ""),
        "blurb": str(global_record.get("blurb") or ""),
        "safety_note": str(global_record.get("safety_note") or ""),
        "is_venomous_or_hazardous": bool(global_record.get("is_venomous_or_hazardous", False)),
        "citations": list(global_record.get("citations") or []),
        "regional_habitat": str(
            regional_enrichment.get("regional_habitat")
            or region_species_item.get("regional_habitat")
            or ""
        ),
        "regulation_note": str(
            regional_enrichment.get("regulation_note")
            or region_species_item.get("regulation_note")
            or ""
        ),
        "trophy_photo_url": trophy_photo_url,
    }


def create_sighting(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    gemini_client: GeminiWildlifeClient | None = None,
    ssm_client: Any = None,
    settings: Settings | None = None,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Handle POST /regions/{region_id}/sightings."""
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

    timestamp = now_iso or datetime.now(timezone.utc).isoformat()
    try:
        observed_at = _normalize_iso_timestamp(body.get("observed_at"), timestamp)
        lat_dec, lng_dec = _parse_optional_coordinates(body)
    except ValueError as exc:
        return error_response(400, "INVALID_REQUEST", str(exc))

    raw_label = body.get("location_label")
    location_label = raw_label.strip()[:160] if isinstance(raw_label, str) and raw_label.strip() else None

    raw_notes = body.get("notes")
    notes = raw_notes.strip()[:2000] if isinstance(raw_notes, str) else ""

    cfg = settings or Settings.from_env()
    if (
        not cfg.regions_table
        or not cfg.species_table
        or not cfg.region_species_table
        or not cfg.user_unlocks_table
        or not cfg.user_sightings_table
        or not cfg.photos_bucket
    ):
        return error_response(500, "CONFIG_ERROR", "Sightings handler resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    regions_table = ddb.Table(cfg.regions_table)
    region_species_table = ddb.Table(cfg.region_species_table)
    user_unlocks_table = ddb.Table(cfg.user_unlocks_table)
    user_sightings_table = ddb.Table(cfg.user_sightings_table)

    region_item = regions_table.get_item(Key={"region_id": region_id}).get("Item")
    if not isinstance(region_item, dict) or not bool(region_item.get("is_active", False)):
        return error_response(404, "REGION_NOT_FOUND", f"Active region '{region_id}' was not found.")
    region_display_name = str(region_item.get("display_name") or region_id)

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    try:
        tmp_obj = resolved_s3.get_object(Bucket=cfg.photos_bucket, Key=upload_key)
        image_bytes = tmp_obj["Body"].read()
        source_content_type = str(tmp_obj.get("ContentType") or "image/jpeg")
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "NotFound"):
            return error_response(
                404,
                "UPLOAD_NOT_FOUND",
                "Uploaded photo was not found or has expired. Please upload the photo again.",
            )
        return error_response(502, "STORAGE_ERROR", "Unable to read uploaded photo from storage.")

    # Validate image is readable and build thumbnail bytes before any writes
    try:
        thumbnail_bytes = _generate_thumbnail_jpeg(image_bytes)
    except (UnidentifiedImageError, OSError, ValueError):
        return error_response(400, "INVALID_IMAGE", "Uploaded file is not a valid image.")

    ai_client: GeminiWildlifeClient | None = gemini_client

    def _get_ai_client() -> GeminiWildlifeClient:
        nonlocal ai_client
        if ai_client is None:
            ai_client = GeminiWildlifeClient.from_settings(cfg, ssm_client=ssm_client)
        return ai_client

    # Step 1: Resolve confirmed species (either manual override or picked candidate)
    raw_manual = body.get("manual_species_name")
    manual_input = raw_manual.strip() if isinstance(raw_manual, str) and raw_manual.strip() else None

    existing_region_species: dict[str, Any] | None = None
    scientific_slug = ""
    scientific_display_name = ""
    common_name = ""
    category = ""
    habitat_type = ""
    native_status = "native"

    if manual_input:
        try:
            validation = _get_ai_client().validate_manual_species(
                species_input=manual_input,
                region_display_name=region_display_name,
                region_id=region_id,
            )
        except GeminiClientError as exc:
            return error_response(
                503,
                "VALIDATION_UNAVAILABLE",
                f"Unable to validate species right now. Please try again: {exc}",
            )

        if not validation.valid_in_region:
            return error_response(
                422,
                "INVALID_SPECIES_FOR_REGION",
                validation.rejection_reason
                or f"'{manual_input}' is not a valid wildlife species for {region_display_name}.",
            )

        assert validation.scientific_name_slug is not None
        assert validation.scientific_display_name is not None
        assert validation.common_name is not None
        assert validation.category is not None
        assert validation.habitat_type is not None

        scientific_slug = validation.scientific_name_slug
        scientific_display_name = validation.scientific_display_name
        common_name = validation.common_name
        category = validation.category
        habitat_type = validation.habitat_type
        native_status = validation.native_status or "native"

        existing_region_species = _find_region_species(
            region_species_table,
            region_id,
            scientific_slug,
            common_name=common_name,
        )
        if existing_region_species is not None:
            scientific_slug = str(existing_region_species["scientific_name"])
            scientific_display_name = str(
                existing_region_species.get("scientific_display_name") or scientific_display_name
            )
            common_name = str(existing_region_species.get("common_name") or common_name)
            category = str(existing_region_species.get("category") or category)
            habitat_type = str(existing_region_species.get("habitat_type") or habitat_type)
            native_status = str(existing_region_species.get("native_status") or native_status)
    else:
        raw_sci = body.get("scientific_name") or body.get("scientific_display_name") or ""
        if not isinstance(raw_sci, str) or not raw_sci.strip():
            return error_response(
                400,
                "INVALID_SPECIES",
                "Either scientific_name or manual_species_name is required.",
            )
        scientific_slug = normalize_scientific_name(raw_sci)
        if not scientific_slug or "-" not in scientific_slug:
            return error_response(
                400,
                "INVALID_SPECIES",
                "scientific_name must be a valid binomial species name.",
            )
        raw_common = body.get("common_name")
        common_name = raw_common.strip() if isinstance(raw_common, str) else ""

        existing_region_species = _find_region_species(
            region_species_table,
            region_id,
            scientific_slug,
            common_name=common_name or None,
        )
        if existing_region_species is not None:
            scientific_slug = str(existing_region_species["scientific_name"])
            scientific_display_name = str(
                existing_region_species.get("scientific_display_name")
                or format_scientific_display_name(scientific_slug)
            )
            common_name = str(existing_region_species.get("common_name") or common_name or scientific_display_name)
            category = str(existing_region_species["category"])
            habitat_type = str(existing_region_species["habitat_type"])
            native_status = str(existing_region_species.get("native_status") or "native")
        else:
            raw_cat = body.get("category")
            raw_hab = body.get("habitat_type")
            if not common_name:
                return error_response(400, "INVALID_SPECIES", "common_name is required for unlisted species.")
            if not isinstance(raw_cat, str) or raw_cat not in VALID_CATEGORIES:
                return error_response(400, "INVALID_SPECIES", "Valid category is required for unlisted species.")
            if not isinstance(raw_hab, str) or raw_hab not in VALID_HABITATS:
                return error_response(400, "INVALID_SPECIES", "Valid habitat_type is required for unlisted species.")
            scientific_display_name = format_scientific_display_name(
                str(body.get("scientific_display_name") or scientific_slug)
            )
            category = raw_cat
            habitat_type = raw_hab
            raw_status = body.get("native_status")
            native_status = str(raw_status) if raw_status in ("native", "invasive", "migratory") else "native"

    # Step 2: Cache-first grounded enrichment BEFORE photo promotion or bonus registration
    # Lazy Gemini client creation: only touch SSM/Gemini if enrichment actually misses cache!
    class _LazyGeminiProxy:
        def generate_grounded_json(self, **kwargs: Any) -> Any:
            return _get_ai_client().generate_grounded_json(**kwargs)

    try:
        enrichment = ensure_species_enriched(
            ddb=ddb,
            species_table_name=cfg.species_table,
            region_species_table_name=cfg.region_species_table,
            region_id=region_id,
            region_display_name=region_display_name,
            scientific_name=scientific_slug,
            common_name=common_name,
            scientific_display_name=scientific_display_name,
            gemini_client=_LazyGeminiProxy(),  # type: ignore[arg-type]
            existing_region_species=existing_region_species,
            now_iso=timestamp,
        )
    except (EnrichmentError, GeminiClientError) as exc:
        return error_response(
            503,
            "ENRICHMENT_UNAVAILABLE",
            f"Unable to fetch verified species details right now. Your photo is saved—please retry: {exc}",
        )

    # Step 3: Auto-register unlisted valid species as a regional Bonus Discovery
    if existing_region_species is None:
        bonus_dex = _allocate_bonus_dex_number(regions_table, region_id)
        bonus_item: dict[str, Any] = {
            "region_id": region_id,
            "scientific_name": scientific_slug,
            "scientific_display_name": scientific_display_name,
            "common_name": common_name,
            "dex_number": bonus_dex,
            "category": category,
            "habitat_type": habitat_type,
            "native_status": str(enrichment.regional_enrichment["native_status"]),
            "regional_habitat": str(enrichment.regional_enrichment["regional_habitat"]),
            "regulation_note": str(enrichment.regional_enrichment["regulation_note"]),
            "region_enriched_at": str(enrichment.regional_enrichment["region_enriched_at"]),
            "is_bonus": True,
            "created_at": timestamp,
            "updated_at": timestamp,
        }
        try:
            region_species_table.put_item(
                Item=bonus_item,
                ConditionExpression="attribute_not_exists(scientific_name)",
            )
            region_species_item = bonus_item
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                fetched = region_species_table.get_item(
                    Key={"region_id": region_id, "scientific_name": scientific_slug}
                ).get("Item")
                region_species_item = fetched if isinstance(fetched, dict) else bonus_item
            else:
                raise
    else:
        region_species_item = dict(existing_region_species)
        region_species_item.update(enrichment.regional_enrichment)

    # Step 4: Promote S3 photo from tmp/ to permanent user-scoped path + write thumbnail + delete tmp
    sighting_id = str(uuid.uuid4())
    photo_key = f"users/{user.user_id}/sightings/{sighting_id}/original.jpg"
    thumb_key = f"users/{user.user_id}/sightings/{sighting_id}/thumb.jpg"

    resolved_s3.put_object(
        Bucket=cfg.photos_bucket,
        Key=photo_key,
        Body=image_bytes,
        ContentType=source_content_type,
    )
    resolved_s3.put_object(
        Bucket=cfg.photos_bucket,
        Key=thumb_key,
        Body=thumbnail_bytes,
        ContentType="image/jpeg",
    )
    resolved_s3.delete_object(Bucket=cfg.photos_bucket, Key=upload_key)

    # Step 5: Persist UserSightings and conditionally update UserUnlocks
    user_region_key = f"{user.user_id}#{region_id}"
    user_species_key = f"{user.user_id}#{region_id}#{scientific_slug}"

    sighting_item: dict[str, Any] = {
        "user_id": user.user_id,
        "sighting_id": sighting_id,
        "user_region_key": user_region_key,
        "user_species_key": user_species_key,
        "region_id": region_id,
        "scientific_name": scientific_slug,
        "observed_at": observed_at,
        "photo_key": photo_key,
        "thumbnail_key": thumb_key,
        "notes": notes,
        "created_at": timestamp,
        "updated_at": timestamp,
    }
    if location_label is not None:
        sighting_item["location_label"] = location_label
    if lat_dec is not None and lng_dec is not None:
        sighting_item["lat"] = lat_dec
        sighting_item["lng"] = lng_dec

    user_sightings_table.put_item(Item=sighting_item)

    unlock_resp = user_unlocks_table.update_item(
        Key={
            "user_region_key": user_region_key,
            "scientific_name": scientific_slug,
        },
        UpdateExpression=(
            "ADD sighting_count :one "
            "SET last_seen_at = :observed_at, "
            "first_seen_at = if_not_exists(first_seen_at, :observed_at), "
            "unlocked_at = if_not_exists(unlocked_at, :now), "
            "trophy_photo_key = if_not_exists(trophy_photo_key, :photo_key), "
            "trophy_sighting_id = if_not_exists(trophy_sighting_id, :sighting_id), "
            "updated_at = :now"
        ),
        ExpressionAttributeValues={
            ":one": 1,
            ":observed_at": observed_at,
            ":now": timestamp,
            ":photo_key": photo_key,
            ":sighting_id": sighting_id,
        },
        ReturnValues="ALL_OLD",
    )

    old_unlock = unlock_resp.get("Attributes") or {}
    newly_unlocked = len(old_unlock) == 0
    new_sighting_count = int(old_unlock.get("sighting_count", 0)) + 1
    trophy_photo_key = str(old_unlock.get("trophy_photo_key") or photo_key)
    trophy_sighting_id = str(old_unlock.get("trophy_sighting_id") or sighting_id)
    unlocked_at = str(old_unlock.get("unlocked_at") or timestamp)
    first_seen_at = str(old_unlock.get("first_seen_at") or observed_at)

    trophy_photo_url = _presign_get_url(resolved_s3, cfg.photos_bucket, trophy_photo_key)

    species_profile = _build_species_profile(
        region_species_item=region_species_item,
        global_record=enrichment.global_record,
        regional_enrichment=enrichment.regional_enrichment,
        trophy_photo_url=trophy_photo_url,
    )

    return json_response(
        201,
        {
            "newly_unlocked": newly_unlocked,
            "sighting": _serialize_sighting(sighting_item, s3_client=resolved_s3, bucket=cfg.photos_bucket),
            "unlock": {
                "region_id": region_id,
                "scientific_name": scientific_slug,
                "sighting_count": new_sighting_count,
                "unlocked_at": unlocked_at,
                "first_seen_at": first_seen_at,
                "last_seen_at": observed_at,
                "trophy_photo_key": trophy_photo_key,
                "trophy_photo_url": trophy_photo_url,
                "trophy_sighting_id": trophy_sighting_id,
            },
            "species": species_profile,
        },
    )


def _query_user_species_sightings(
    user_sightings_table: Any,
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
        resp = user_sightings_table.query(**query_kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        query_kwargs["ExclusiveStartKey"] = last_key
    items.sort(key=lambda s: str(s.get("observed_at", "")), reverse=True)
    return items


def update_sighting(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Handle PATCH /sightings/{sighting_id} for the authenticated owner."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_sighting_id = path_params.get("sighting_id")
    if not isinstance(raw_sighting_id, str) or not raw_sighting_id.strip():
        return error_response(400, "INVALID_SIGHTING_ID", "sighting_id path parameter is required.")
    sighting_id = raw_sighting_id.strip()

    try:
        body = _parse_json_body(event)
    except (ValueError, json.JSONDecodeError) as exc:
        return error_response(400, "INVALID_REQUEST", f"Invalid JSON request body: {exc}")

    cfg = settings or Settings.from_env()
    if not cfg.user_sightings_table or not cfg.photos_bucket:
        return error_response(500, "CONFIG_ERROR", "Sightings table or photos bucket is not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    user_sightings_table = ddb.Table(cfg.user_sightings_table)

    existing = user_sightings_table.get_item(
        Key={"user_id": user.user_id, "sighting_id": sighting_id}
    ).get("Item")
    if not isinstance(existing, dict):
        return error_response(404, "SIGHTING_NOT_FOUND", "Sighting not found.")

    timestamp = now_iso or datetime.now(timezone.utc).isoformat()
    set_clauses: list[str] = ["updated_at = :updated_at"]
    remove_clauses: list[str] = []
    expr_values: dict[str, Any] = {":updated_at": timestamp}
    changed = False

    if "notes" in body:
        raw_notes = body.get("notes")
        if raw_notes is not None and not isinstance(raw_notes, str):
            return error_response(400, "INVALID_REQUEST", "notes must be a string.")
        set_clauses.append("notes = :notes")
        expr_values[":notes"] = (raw_notes or "").strip()[:2000]
        changed = True

    if "observed_at" in body:
        try:
            normalized_ts = _normalize_iso_timestamp(body.get("observed_at"), str(existing["observed_at"]))
        except ValueError as exc:
            return error_response(400, "INVALID_REQUEST", str(exc))
        set_clauses.append("observed_at = :observed_at")
        expr_values[":observed_at"] = normalized_ts
        changed = True

    if "location_label" in body:
        raw_label = body.get("location_label")
        if raw_label is not None and not isinstance(raw_label, str):
            return error_response(400, "INVALID_REQUEST", "location_label must be a string or null.")
        cleaned_label = raw_label.strip()[:160] if isinstance(raw_label, str) else ""
        if cleaned_label:
            set_clauses.append("location_label = :location_label")
            expr_values[":location_label"] = cleaned_label
        else:
            remove_clauses.append("location_label")
        changed = True

    if "lat" in body or "lng" in body:
        if body.get("lat") is None and body.get("lng") is None:
            remove_clauses.extend(["lat", "lng"])
            changed = True
        else:
            try:
                lat_dec, lng_dec = _parse_optional_coordinates(body)
            except ValueError as exc:
                return error_response(400, "INVALID_REQUEST", str(exc))
            assert lat_dec is not None and lng_dec is not None
            set_clauses.extend(["lat = :lat", "lng = :lng"])
            expr_values[":lat"] = lat_dec
            expr_values[":lng"] = lng_dec
            changed = True

    if not changed:
        return error_response(
            400,
            "NO_UPDATES",
            "Provide at least one editable field: notes, observed_at, location_label, or lat/lng.",
        )

    update_expr = f"SET {', '.join(set_clauses)}"
    if remove_clauses:
        update_expr += f" REMOVE {', '.join(remove_clauses)}"

    updated = user_sightings_table.update_item(
        Key={"user_id": user.user_id, "sighting_id": sighting_id},
        UpdateExpression=update_expr,
        ExpressionAttributeValues=expr_values,
        ReturnValues="ALL_NEW",
    )["Attributes"]

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    return json_response(
        200,
        {
            "sighting": _serialize_sighting(updated, s3_client=resolved_s3, bucket=cfg.photos_bucket),
        },
    )


def delete_sighting(
    event: Mapping[str, Any],
    _context: Any = None,
    *,
    dynamodb_resource: Any = None,
    s3_client: Any = None,
    settings: Settings | None = None,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Handle DELETE /sightings/{sighting_id}: remove S3 photos, promote next trophy, or re-lock if last."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    path_params = event.get("pathParameters") or {}
    raw_sighting_id = path_params.get("sighting_id")
    if not isinstance(raw_sighting_id, str) or not raw_sighting_id.strip():
        return error_response(400, "INVALID_SIGHTING_ID", "sighting_id path parameter is required.")
    sighting_id = raw_sighting_id.strip()

    cfg = settings or Settings.from_env()
    if not cfg.user_sightings_table or not cfg.user_unlocks_table or not cfg.photos_bucket:
        return error_response(500, "CONFIG_ERROR", "Sightings delete resources are not configured.")

    ddb = dynamodb_resource or _get_dynamodb_resource(cfg.aws_region)
    user_sightings_table = ddb.Table(cfg.user_sightings_table)
    user_unlocks_table = ddb.Table(cfg.user_unlocks_table)

    existing = user_sightings_table.get_item(
        Key={"user_id": user.user_id, "sighting_id": sighting_id}
    ).get("Item")
    if not isinstance(existing, dict):
        return error_response(404, "SIGHTING_NOT_FOUND", "Sighting not found.")

    region_id = str(existing["region_id"])
    scientific_slug = str(existing["scientific_name"])
    deleted_photo_key = str(existing.get("photo_key") or "")
    deleted_thumb_key = str(existing.get("thumbnail_key") or "")

    resolved_s3 = s3_client if s3_client is not None else _get_s3_client(cfg.aws_region)
    for key in (deleted_photo_key, deleted_thumb_key):
        if key:
            try:
                resolved_s3.delete_object(Bucket=cfg.photos_bucket, Key=key)
            except ClientError:
                pass

    user_sightings_table.delete_item(Key={"user_id": user.user_id, "sighting_id": sighting_id})

    remaining = _query_user_species_sightings(
        user_sightings_table,
        user.user_id,
        region_id,
        scientific_slug,
    )
    user_region_key = f"{user.user_id}#{region_id}"

    if not remaining:
        user_unlocks_table.delete_item(
            Key={
                "user_region_key": user_region_key,
                "scientific_name": scientific_slug,
            }
        )
        return json_response(
            200,
            {
                "deleted_sighting_id": sighting_id,
                "region_id": region_id,
                "scientific_name": scientific_slug,
                "relocked": True,
                "remaining_sightings": 0,
                "new_trophy_photo_url": None,
                "new_trophy_sighting_id": None,
            },
        )

    unlock_item = user_unlocks_table.get_item(
        Key={"user_region_key": user_region_key, "scientific_name": scientific_slug}
    ).get("Item") or {}

    current_trophy_key = str(unlock_item.get("trophy_photo_key") or "")
    current_trophy_sighting_id = str(unlock_item.get("trophy_sighting_id") or "")

    if (
        not current_trophy_key
        or current_trophy_key == deleted_photo_key
        or current_trophy_sighting_id == sighting_id
    ):
        promoted = remaining[0]
        new_trophy_key = str(promoted["photo_key"])
        new_trophy_sighting_id = str(promoted["sighting_id"])
    else:
        new_trophy_key = current_trophy_key
        new_trophy_sighting_id = current_trophy_sighting_id or str(remaining[0]["sighting_id"])

    timestamp = now_iso or datetime.now(timezone.utc).isoformat()
    user_unlocks_table.update_item(
        Key={"user_region_key": user_region_key, "scientific_name": scientific_slug},
        UpdateExpression=(
            "SET sighting_count = :count, "
            "trophy_photo_key = :trophy_key, "
            "trophy_sighting_id = :trophy_sighting_id, "
            "last_seen_at = :last_seen_at, "
            "first_seen_at = :first_seen_at, "
            "updated_at = :updated_at"
        ),
        ExpressionAttributeValues={
            ":count": len(remaining),
            ":trophy_key": new_trophy_key,
            ":trophy_sighting_id": new_trophy_sighting_id,
            ":last_seen_at": str(remaining[0]["observed_at"]),
            ":first_seen_at": str(remaining[-1]["observed_at"]),
            ":updated_at": timestamp,
        },
    )

    return json_response(
        200,
        {
            "deleted_sighting_id": sighting_id,
            "region_id": region_id,
            "scientific_name": scientific_slug,
            "relocked": False,
            "remaining_sightings": len(remaining),
            "new_trophy_photo_url": _presign_get_url(resolved_s3, cfg.photos_bucket, new_trophy_key),
            "new_trophy_sighting_id": new_trophy_sighting_id,
        },
    )


def handler(
    event: Mapping[str, Any],
    context: Any = None,
    **kwargs: Any,
) -> dict[str, Any]:
    """Primary Lambda entrypoint for sightings routes (POST, PATCH, DELETE)."""
    http_method = str(
        ((event.get("requestContext") or {}).get("http") or {}).get("method")
        or event.get("httpMethod")
        or "POST"
    ).upper()
    if http_method == "POST":
        return create_sighting(event, context, **kwargs)
    if http_method == "PATCH":
        return update_sighting(event, context, **kwargs)
    if http_method == "DELETE":
        return delete_sighting(event, context, **kwargs)
    return error_response(405, "METHOD_NOT_ALLOWED", f"Unsupported method: {http_method}")
