"""Lazy, cache-first species enrichment backed by DynamoDB and Gemini + Google Search grounding."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field, ValidationError, field_validator

from services.gemini_client import (
    GeminiClientError,
    GeminiWildlifeClient,
    NativeStatus,
    format_scientific_display_name,
    normalize_scientific_name,
)


class EnrichmentError(RuntimeError):
    """Raised when grounded species enrichment fails or yields incomplete data."""


class Citation(BaseModel):
    """Verified web grounding citation."""

    title: str = Field(min_length=1, max_length=240)
    url: str = Field(min_length=1, max_length=1000)

    @field_validator("title", "url", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class GlobalSpeciesFacts(BaseModel):
    """Validated global species facts stored once per canonical scientific name."""

    common_name: str = Field(min_length=1, max_length=140)
    scientific_display_name: str = Field(min_length=1, max_length=140)
    size_summary: str = Field(min_length=2, max_length=240)
    weight_summary: str = Field(min_length=2, max_length=240)
    blurb: str = Field(min_length=10, max_length=1200)
    safety_note: str = Field(min_length=2, max_length=500)
    is_venomous_or_hazardous: bool
    citations: list[Citation] = Field(default_factory=list)

    @field_validator(
        "common_name",
        "scientific_display_name",
        "size_summary",
        "weight_summary",
        "blurb",
        "safety_note",
        mode="before",
    )
    @classmethod
    def _strip_required(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class RegionalSpeciesFacts(BaseModel):
    """Validated region-specific ecological and regulatory facts stored in RegionSpecies."""

    native_status: NativeStatus
    regional_habitat: str = Field(min_length=4, max_length=600)
    regulation_note: str = Field(min_length=4, max_length=600)

    @field_validator("regional_habitat", "regulation_note", mode="before")
    @classmethod
    def _strip_required(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class CombinedSpeciesFacts(GlobalSpeciesFacts, RegionalSpeciesFacts):
    """Combined global + regional payload fetched in a single grounded search call on double miss."""


@dataclass(frozen=True, slots=True)
class EnrichedSpeciesResult:
    """Combined global and regional species records after cache-first enrichment."""

    scientific_name: str
    global_record: dict[str, Any]
    regional_enrichment: dict[str, Any]
    global_cache_hit: bool
    regional_cache_hit: bool


def _is_global_cached(item: dict[str, Any] | None) -> bool:
    if not isinstance(item, dict):
        return False
    required_strings = (
        "common_name",
        "scientific_display_name",
        "size_summary",
        "weight_summary",
        "blurb",
        "safety_note",
        "enriched_at",
    )
    if not all(isinstance(item.get(k), str) and str(item.get(k)).strip() for k in required_strings):
        return False
    return isinstance(item.get("is_venomous_or_hazardous"), bool)


def _is_regional_cached(item: dict[str, Any] | None) -> bool:
    if not isinstance(item, dict):
        return False
    required_strings = ("native_status", "regional_habitat", "regulation_note", "region_enriched_at")
    return all(isinstance(item.get(k), str) and str(item.get(k)).strip() for k in required_strings)


def _merge_citations(
    payload_citations: list[Citation],
    grounding_citations: list[dict[str, str]],
) -> list[dict[str, str]]:
    merged: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for raw in grounding_citations:
        url = str(raw.get("url") or "").strip()
        title = str(raw.get("title") or url).strip()
        if url and url not in seen_urls:
            seen_urls.add(url)
            merged.append({"title": title, "url": url})
    for cit in payload_citations:
        if cit.url not in seen_urls:
            seen_urls.add(cit.url)
            merged.append({"title": cit.title, "url": cit.url})
    return merged


def _build_global_prompt(common_name: str, scientific_display_name: str) -> str:
    return (
        f"Research verified wildlife biology facts for {common_name} ({scientific_display_name}) using Google Search.\n"
        "Return a single JSON object (no markdown commentary) with these exact keys:\n"
        '- "common_name": standard English common name\n'
        f'- "scientific_display_name": "{scientific_display_name}"\n'
        '- "size_summary": typical adult length and/or height in imperial and metric units\n'
        '- "weight_summary": typical adult weight range in imperial and metric units\n'
        '- "blurb": concise 2-3 sentence naturalist field-guide description\n'
        '- "safety_note": clear handling, bite, sting, spine, or venomous hazard note (state if generally harmless)\n'
        '- "is_venomous_or_hazardous": boolean (true if venomous, toxic, or poses significant injury risk)\n'
        '- "citations": list of {"title": "...", "url": "..."} authoritative references used'
    )


def _build_regional_prompt(
    common_name: str,
    scientific_display_name: str,
    region_display_name: str,
) -> str:
    return (
        f"Research verified regional wildlife facts for {common_name} ({scientific_display_name}) "
        f"specifically in {region_display_name} using Google Search.\n"
        "Return a single JSON object (no markdown commentary) with these exact keys:\n"
        '- "native_status": one of "native", "invasive", or "migratory"\n'
        f'- "regional_habitat": 1-2 sentences describing where it is found in {region_display_name}\n'
        f'- "regulation_note": 1-2 sentences covering conservation status, protected species status, '
        f"or fishing/wildlife relocation regulations in {region_display_name}"
    )


def _build_combined_prompt(
    common_name: str,
    scientific_display_name: str,
    region_display_name: str,
) -> str:
    return (
        f"Research verified wildlife facts for {common_name} ({scientific_display_name}) globally and "
        f"specifically in {region_display_name} using Google Search.\n"
        "Return a single JSON object (no markdown commentary) with these exact keys:\n"
        '- "common_name": standard English common name\n'
        f'- "scientific_display_name": "{scientific_display_name}"\n'
        '- "size_summary": typical adult length and/or height in imperial and metric units\n'
        '- "weight_summary": typical adult weight range in imperial and metric units\n'
        '- "blurb": concise 2-3 sentence naturalist field-guide description\n'
        '- "safety_note": clear handling, bite, sting, spine, or venomous hazard note (state if generally harmless)\n'
        '- "is_venomous_or_hazardous": boolean (true if venomous, toxic, or poses significant injury risk)\n'
        '- "citations": list of {"title": "...", "url": "..."} authoritative references used\n'
        '- "native_status": one of "native", "invasive", or "migratory" in the region\n'
        f'- "regional_habitat": 1-2 sentences describing where it is found in {region_display_name}\n'
        f'- "regulation_note": 1-2 sentences covering conservation status, protected status, or '
        f"fishing/relocation regulations in {region_display_name}"
    )


def ensure_species_enriched(
    *,
    ddb: Any,
    species_table_name: str,
    region_species_table_name: str,
    region_id: str,
    region_display_name: str,
    scientific_name: str,
    common_name: str,
    scientific_display_name: str,
    gemini_client: GeminiWildlifeClient,
    existing_region_species: dict[str, Any] | None = None,
    now_iso: str | None = None,
) -> EnrichedSpeciesResult:
    """Fetch or lazily enrich and cache global and regional species facts.

    Guarantees:
    - Zero Gemini calls when both global (`Species`) and regional (`RegionSpecies`) records are cached.
    - When global is cached and regional is missing (e.g., a second region), global `Species` is never modified.
    - On Gemini or Pydantic validation failure, zero partial records are written to DynamoDB.
    """
    slug = normalize_scientific_name(scientific_name or scientific_display_name)
    if not slug:
        raise EnrichmentError("Canonical scientific_name is required for enrichment.")
    display_sci = format_scientific_display_name(scientific_display_name or slug)
    timestamp = now_iso or datetime.now(timezone.utc).isoformat()

    species_table = ddb.Table(species_table_name)
    region_species_table = ddb.Table(region_species_table_name)

    species_item = species_table.get_item(Key={"scientific_name": slug}).get("Item")
    if existing_region_species is not None:
        region_species_item: dict[str, Any] | None = existing_region_species
    else:
        region_species_item = region_species_table.get_item(
            Key={"region_id": region_id, "scientific_name": slug}
        ).get("Item")

    has_global = _is_global_cached(species_item)
    has_regional = _is_regional_cached(region_species_item)

    if has_global and has_regional:
        assert isinstance(species_item, dict)
        assert isinstance(region_species_item, dict)
        return EnrichedSpeciesResult(
            scientific_name=slug,
            global_record=dict(species_item),
            regional_enrichment={
                "native_status": str(region_species_item["native_status"]),
                "regional_habitat": str(region_species_item["regional_habitat"]),
                "regulation_note": str(region_species_item["regulation_note"]),
                "region_enriched_at": str(region_species_item["region_enriched_at"]),
            },
            global_cache_hit=True,
            regional_cache_hit=True,
        )

    new_global_record: dict[str, Any] | None = None
    new_regional_record: dict[str, Any] | None = None

    try:
        if not has_global and not has_regional:
            combined, grounding_citations = gemini_client.generate_grounded_json(
                prompt=_build_combined_prompt(common_name, display_sci, region_display_name),
                schema_cls=CombinedSpeciesFacts,
            )
            assert isinstance(combined, CombinedSpeciesFacts)
            global_facts = GlobalSpeciesFacts(
                common_name=combined.common_name,
                scientific_display_name=display_sci,
                size_summary=combined.size_summary,
                weight_summary=combined.weight_summary,
                blurb=combined.blurb,
                safety_note=combined.safety_note,
                is_venomous_or_hazardous=combined.is_venomous_or_hazardous,
                citations=combined.citations,
            )
            regional_facts = RegionalSpeciesFacts(
                native_status=combined.native_status,
                regional_habitat=combined.regional_habitat,
                regulation_note=combined.regulation_note,
            )
            merged_citations = _merge_citations(global_facts.citations, grounding_citations)
            new_global_record = {
                "scientific_name": slug,
                "common_name": global_facts.common_name,
                "scientific_display_name": display_sci,
                "size_summary": global_facts.size_summary,
                "weight_summary": global_facts.weight_summary,
                "blurb": global_facts.blurb,
                "safety_note": global_facts.safety_note,
                "is_venomous_or_hazardous": global_facts.is_venomous_or_hazardous,
                "citations": merged_citations,
                "enriched_at": timestamp,
                "updated_at": timestamp,
            }
            new_regional_record = {
                "native_status": regional_facts.native_status,
                "regional_habitat": regional_facts.regional_habitat,
                "regulation_note": regional_facts.regulation_note,
                "region_enriched_at": timestamp,
            }
        elif not has_global:
            global_facts_raw, grounding_citations = gemini_client.generate_grounded_json(
                prompt=_build_global_prompt(common_name, display_sci),
                schema_cls=GlobalSpeciesFacts,
            )
            assert isinstance(global_facts_raw, GlobalSpeciesFacts)
            merged_citations = _merge_citations(global_facts_raw.citations, grounding_citations)
            new_global_record = {
                "scientific_name": slug,
                "common_name": global_facts_raw.common_name,
                "scientific_display_name": display_sci,
                "size_summary": global_facts_raw.size_summary,
                "weight_summary": global_facts_raw.weight_summary,
                "blurb": global_facts_raw.blurb,
                "safety_note": global_facts_raw.safety_note,
                "is_venomous_or_hazardous": global_facts_raw.is_venomous_or_hazardous,
                "citations": merged_citations,
                "enriched_at": timestamp,
                "updated_at": timestamp,
            }
        else:
            regional_facts_raw, _ = gemini_client.generate_grounded_json(
                prompt=_build_regional_prompt(common_name, display_sci, region_display_name),
                schema_cls=RegionalSpeciesFacts,
            )
            assert isinstance(regional_facts_raw, RegionalSpeciesFacts)
            new_regional_record = {
                "native_status": regional_facts_raw.native_status,
                "regional_habitat": regional_facts_raw.regional_habitat,
                "regulation_note": regional_facts_raw.regulation_note,
                "region_enriched_at": timestamp,
            }
    except (GeminiClientError, ValidationError, ValueError) as exc:
        raise EnrichmentError(f"Grounded enrichment failed for '{slug}': {exc}") from exc

    # Validation succeeded completely — persist validated records now.
    if new_global_record is not None:
        species_table.put_item(Item=new_global_record)
        final_global = new_global_record
    else:
        assert isinstance(species_item, dict)
        final_global = dict(species_item)

    if new_regional_record is not None:
        if isinstance(region_species_item, dict):
            region_species_table.update_item(
                Key={"region_id": region_id, "scientific_name": slug},
                UpdateExpression=(
                    "SET native_status = :native_status, "
                    "regional_habitat = :regional_habitat, "
                    "regulation_note = :regulation_note, "
                    "region_enriched_at = :region_enriched_at, "
                    "updated_at = :updated_at"
                ),
                ExpressionAttributeValues={
                    ":native_status": new_regional_record["native_status"],
                    ":regional_habitat": new_regional_record["regional_habitat"],
                    ":regulation_note": new_regional_record["regulation_note"],
                    ":region_enriched_at": new_regional_record["region_enriched_at"],
                    ":updated_at": timestamp,
                },
            )
        final_regional = new_regional_record
    else:
        assert isinstance(region_species_item, dict)
        final_regional = {
            "native_status": str(region_species_item["native_status"]),
            "regional_habitat": str(region_species_item["regional_habitat"]),
            "regulation_note": str(region_species_item["regulation_note"]),
            "region_enriched_at": str(region_species_item["region_enriched_at"]),
        }

    return EnrichedSpeciesResult(
        scientific_name=slug,
        global_record=final_global,
        regional_enrichment=final_regional,
        global_cache_hit=has_global,
        regional_cache_hit=has_regional,
    )
