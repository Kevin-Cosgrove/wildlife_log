"""Unit and moto tests for cache-first grounded species enrichment."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import boto3
import pytest
from moto import mock_aws

from services.enrichment import EnrichmentError, ensure_species_enriched
from services.gemini_client import GeminiWildlifeClient


def _create_tables(ddb: boto3.resources.base.ServiceResource) -> None:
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


def _grounded_response(payload: dict, citations: list[tuple[str, str]]) -> SimpleNamespace:
    chunks = [
        SimpleNamespace(web=SimpleNamespace(title=title, uri=url))
        for title, url in citations
    ]
    return SimpleNamespace(
        text=json.dumps(payload),
        parsed=None,
        candidates=[
            SimpleNamespace(
                grounding_metadata=SimpleNamespace(grounding_chunks=chunks)
            )
        ],
    )


@mock_aws
def test_cache_miss_calls_grounded_gemini_and_persists_global_and_regional() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(ddb)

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

    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _grounded_response(
        {
            "common_name": "Common Snook",
            "scientific_display_name": "Centropomus undecimalis",
            "size_summary": "20-38 inches (50-96 cm) typical adult length",
            "weight_summary": "5-25 lb (2.3-11.3 kg)",
            "blurb": "A prized estuarine game fish recognized by its bold black lateral line.",
            "safety_note": "Razor-sharp gill plates can slice hands; lip carefully.",
            "is_venomous_or_hazardous": False,
            "citations": [],
            "native_status": "native",
            "regional_habitat": "Mangrove shorelines, passes, and brackish estuaries across Southwest Florida.",
            "regulation_note": "Strict FWC slot limit (28-33 in) and seasonal closures apply on Florida's Gulf coast.",
        },
        citations=[("FWC Common Snook", "https://myfwc.com/wildlifehabitats/profiles/saltwater/snook/")],
    )
    ai = GeminiWildlifeClient(genai_client=mock_genai)

    result = ensure_species_enriched(
        ddb=ddb,
        species_table_name="test-species",
        region_species_table_name="test-region-species",
        region_id="swfl",
        region_display_name="Southwest Florida",
        scientific_name="centropomus-undecimalis",
        common_name="Common Snook",
        scientific_display_name="Centropomus undecimalis",
        gemini_client=ai,
        now_iso="2026-04-10T12:00:00+00:00",
    )

    assert result.global_cache_hit is False
    assert result.regional_cache_hit is False
    assert mock_genai.models.generate_content.call_count == 1

    # Verify global Species record persisted with grounding citation
    stored_global = ddb.Table("test-species").get_item(Key={"scientific_name": "centropomus-undecimalis"})["Item"]
    assert stored_global["size_summary"].startswith("20-38")
    assert stored_global["is_venomous_or_hazardous"] is False
    assert stored_global["citations"] == [
        {"title": "FWC Common Snook", "url": "https://myfwc.com/wildlifehabitats/profiles/saltwater/snook/"}
    ]

    # Verify RegionSpecies preserved dex_number while adding regional enrichment
    stored_regional = ddb.Table("test-region-species").get_item(
        Key={"region_id": "swfl", "scientific_name": "centropomus-undecimalis"}
    )["Item"]
    assert stored_regional["dex_number"] == 1
    assert stored_regional["regional_habitat"].startswith("Mangrove")
    assert stored_regional["region_enriched_at"] == "2026-04-10T12:00:00+00:00"

    # Second call MUST hit cache and invoke ZERO Gemini calls
    result2 = ensure_species_enriched(
        ddb=ddb,
        species_table_name="test-species",
        region_species_table_name="test-region-species",
        region_id="swfl",
        region_display_name="Southwest Florida",
        scientific_name="centropomus-undecimalis",
        common_name="Common Snook",
        scientific_display_name="Centropomus undecimalis",
        gemini_client=ai,
    )
    assert result2.global_cache_hit is True
    assert result2.regional_cache_hit is True
    assert mock_genai.models.generate_content.call_count == 1


@mock_aws
def test_second_region_reuses_global_species_and_enriches_regional_only() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(ddb)

    ddb.Table("test-species").put_item(
        Item={
            "scientific_name": "centropomus-undecimalis",
            "common_name": "Common Snook",
            "scientific_display_name": "Centropomus undecimalis",
            "size_summary": "20-38 inches",
            "weight_summary": "5-25 lb",
            "blurb": "Cached global blurb.",
            "safety_note": "Sharp gill plates.",
            "is_venomous_or_hazardous": False,
            "citations": [{"title": "FWC", "url": "https://myfwc.com/snook"}],
            "enriched_at": "2026-01-01T00:00:00+00:00",
        }
    )
    ddb.Table("test-region-species").put_item(
        Item={
            "region_id": "texas-gulf",
            "scientific_name": "centropomus-undecimalis",
            "scientific_display_name": "Centropomus undecimalis",
            "common_name": "Common Snook",
            "dex_number": 5,
            "category": "fish",
            "habitat_type": "water",
            "native_status": "native",
            "is_bonus": False,
        }
    )

    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _grounded_response(
        {
            "native_status": "native",
            "regional_habitat": "Lower Laguna Madre and South Texas coastal passes.",
            "regulation_note": "TPWD bag limit of 1 fish per day between 24 and 28 inches.",
        },
        citations=[],
    )
    ai = GeminiWildlifeClient(genai_client=mock_genai)

    result = ensure_species_enriched(
        ddb=ddb,
        species_table_name="test-species",
        region_species_table_name="test-region-species",
        region_id="texas-gulf",
        region_display_name="Texas Gulf Coast",
        scientific_name="centropomus-undecimalis",
        common_name="Common Snook",
        scientific_display_name="Centropomus undecimalis",
        gemini_client=ai,
    )

    assert result.global_cache_hit is True
    assert result.regional_cache_hit is False
    assert mock_genai.models.generate_content.call_count == 1
    assert result.global_record["blurb"] == "Cached global blurb."
    assert "Laguna Madre" in result.regional_enrichment["regional_habitat"]

    # Global table remains untouched (original enriched_at)
    stored_global = ddb.Table("test-species").get_item(Key={"scientific_name": "centropomus-undecimalis"})["Item"]
    assert stored_global["enriched_at"] == "2026-01-01T00:00:00+00:00"


@mock_aws
def test_transient_gemini_failure_writes_zero_partial_cache_records() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(ddb)

    ddb.Table("test-region-species").put_item(
        Item={
            "region_id": "swfl",
            "scientific_name": "agkistrodon-conanti",
            "scientific_display_name": "Agkistrodon conanti",
            "common_name": "Florida Cottonmouth",
            "dex_number": 55,
            "category": "reptile_amphibian",
            "habitat_type": "both",
            "native_status": "native",
            "is_bonus": False,
        }
    )

    mock_genai = MagicMock()
    mock_genai.models.generate_content.side_effect = TimeoutError("upstream grounding timeout")
    ai = GeminiWildlifeClient(genai_client=mock_genai)

    with pytest.raises(EnrichmentError):
        ensure_species_enriched(
            ddb=ddb,
            species_table_name="test-species",
            region_species_table_name="test-region-species",
            region_id="swfl",
            region_display_name="Southwest Florida",
            scientific_name="agkistrodon-conanti",
            common_name="Florida Cottonmouth",
            scientific_display_name="Agkistrodon conanti",
            gemini_client=ai,
        )

    # Global Species table MUST have no record at all
    assert "Item" not in ddb.Table("test-species").get_item(Key={"scientific_name": "agkistrodon-conanti"})
    # RegionSpecies MUST have no region_enriched_at
    regional = ddb.Table("test-region-species").get_item(
        Key={"region_id": "swfl", "scientific_name": "agkistrodon-conanti"}
    )["Item"]
    assert "region_enriched_at" not in regional
    assert "regional_habitat" not in regional


@mock_aws
def test_incomplete_structured_response_writes_zero_partial_cache_records() -> None:
    ddb = boto3.resource("dynamodb", region_name="us-east-1")
    _create_tables(ddb)

    mock_genai = MagicMock()
    # Missing required fields (blurb, weight_summary, regional_habitat, etc.) on both initial and repair call
    mock_genai.models.generate_content.return_value = SimpleNamespace(
        text=json.dumps({"common_name": "Florida Cottonmouth"}),
        parsed=None,
        candidates=[],
    )
    ai = GeminiWildlifeClient(genai_client=mock_genai)

    with pytest.raises(EnrichmentError):
        ensure_species_enriched(
            ddb=ddb,
            species_table_name="test-species",
            region_species_table_name="test-region-species",
            region_id="swfl",
            region_display_name="Southwest Florida",
            scientific_name="agkistrodon-conanti",
            common_name="Florida Cottonmouth",
            scientific_display_name="Agkistrodon conanti",
            gemini_client=ai,
        )

    assert "Item" not in ddb.Table("test-species").get_item(Key={"scientific_name": "agkistrodon-conanti"})
