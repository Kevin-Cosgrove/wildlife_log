"""Unit tests for backend/services/gemini_client.py (SSM key caching, Vision ID, manual validation)."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import boto3
import pytest
from google.genai import types
from moto import mock_aws
from pydantic import BaseModel

from services.gemini_client import (
    DEFAULT_GEMINI_MODEL,
    GeminiClientError,
    GeminiWildlifeClient,
    clear_api_key_cache,
    format_scientific_display_name,
    load_gemini_api_key,
    normalize_scientific_name,
)
from shared.config import Settings


def _fake_response(payload: dict, citations: list[tuple[str, str]] | None = None) -> SimpleNamespace:
    chunks = [
        SimpleNamespace(web=SimpleNamespace(title=title, uri=url))
        for title, url in (citations or [])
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


def test_scientific_name_normalization_enforces_binomial() -> None:
    assert normalize_scientific_name("Centropomus undecimalis") == "centropomus-undecimalis"
    assert normalize_scientific_name("Trichechus manatus latirostris") == "trichechus-manatus"
    assert normalize_scientific_name("  iguana_iguana  ") == "iguana-iguana"
    assert format_scientific_display_name("centropomus-undecimalis") == "Centropomus undecimalis"


@mock_aws
def test_ssm_secure_string_loader_caches_per_cold_start() -> None:
    clear_api_key_cache()
    ssm = boto3.client("ssm", region_name="us-east-1")
    ssm.put_parameter(
        Name="/schoolhouse-rock-prod/gemini-api-key",
        Value="secret-gemini-key-123",
        Type="SecureString",
    )

    spy_ssm = MagicMock(wraps=ssm)
    first = load_gemini_api_key(
        "/schoolhouse-rock-prod/gemini-api-key",
        aws_region="us-east-1",
        ssm_client=spy_ssm,
    )
    second = load_gemini_api_key(
        "/schoolhouse-rock-prod/gemini-api-key",
        aws_region="us-east-1",
        ssm_client=spy_ssm,
    )

    assert first == "secret-gemini-key-123"
    assert second == "secret-gemini-key-123"
    assert spy_ssm.get_parameter.call_count == 1
    clear_api_key_cache()


def test_identify_wildlife_image_seeded_match_with_runner_ups() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _fake_response(
        {
            "is_wildlife": True,
            "valid_in_region": True,
            "rejection_reason": None,
            "candidates": [
                {
                    "common_name": "Common Snook",
                    "scientific_display_name": "Centropomus undecimalis",
                    "scientific_name_slug": "centropomus-undecimalis",
                    "confidence": 0.94,
                    "category": "fish",
                    "habitat_type": "water",
                    "brief_distinguishing_note": "Distinct black lateral line extending to tail.",
                },
                {
                    "common_name": "Tarpon",
                    "scientific_display_name": "Megalops atlanticus",
                    "scientific_name_slug": "megalops-atlanticus",
                    "confidence": 0.22,
                    "category": "fish",
                    "habitat_type": "water",
                    "brief_distinguishing_note": "Large silver scales and upturned mouth.",
                },
            ],
        }
    )

    client = GeminiWildlifeClient(genai_client=mock_genai)
    result = client.identify_wildlife_image(
        image_bytes=b"fake-jpeg-bytes",
        mime_type="image/jpeg",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )

    assert result.is_wildlife is True
    assert result.valid_in_region is True
    assert len(result.candidates) == 2
    assert result.candidates[0].scientific_name_slug == "centropomus-undecimalis"
    assert result.candidates[0].confidence == pytest.approx(0.94)


def test_identify_wildlife_image_bonus_species_normalizes_subspecies() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _fake_response(
        {
            "is_wildlife": True,
            "valid_in_region": True,
            "rejection_reason": None,
            "candidates": [
                {
                    "common_name": "Giant Manta Ray",
                    "scientific_display_name": "Mobula birostris atlanticus",
                    "scientific_name_slug": "mobula-birostris-atlanticus",
                    "confidence": 0.89,
                    "category": "fish",
                    "habitat_type": "water",
                    "brief_distinguishing_note": "Broad cephalic fins and pelagic wingspan.",
                }
            ],
        }
    )

    client = GeminiWildlifeClient(genai_client=mock_genai)
    result = client.identify_wildlife_image(
        image_bytes=b"fake-bytes",
        mime_type="image/jpeg",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )

    assert result.valid_in_region is True
    assert result.candidates[0].scientific_name_slug == "mobula-birostris"
    assert result.candidates[0].scientific_display_name == "Mobula birostris"


def test_identify_wildlife_image_out_of_region_rejection() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _fake_response(
        {
            "is_wildlife": True,
            "valid_in_region": False,
            "rejection_reason": "Polar Bears are native to the Arctic and do not occur in Southwest Florida.",
            "candidates": [
                {
                    "common_name": "Polar Bear",
                    "scientific_display_name": "Ursus maritimus",
                    "scientific_name_slug": "ursus-maritimus",
                    "confidence": 0.99,
                    "category": "mammal",
                    "habitat_type": "both",
                }
            ],
        }
    )

    client = GeminiWildlifeClient(genai_client=mock_genai)
    result = client.identify_wildlife_image(
        image_bytes=b"polar-bear",
        mime_type="image/jpeg",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )

    assert result.is_wildlife is True
    assert result.valid_in_region is False
    assert result.candidates == []
    assert "Southwest Florida" in (result.rejection_reason or "")


def test_identify_wildlife_image_non_wildlife_rejection() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _fake_response(
        {
            "is_wildlife": False,
            "valid_in_region": False,
            "rejection_reason": "This looks like a domestic dog rather than wild Southwest Florida wildlife.",
            "candidates": [],
        }
    )

    client = GeminiWildlifeClient(genai_client=mock_genai)
    result = client.identify_wildlife_image(
        image_bytes=b"golden-retriever",
        mime_type="image/jpeg",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )

    assert result.is_wildlife is False
    assert result.valid_in_region is False
    assert result.candidates == []
    assert "domestic dog" in (result.rejection_reason or "")


def test_validate_manual_species_valid_and_out_of_region() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.side_effect = [
        _fake_response(
            {
                "is_wildlife": True,
                "valid_in_region": True,
                "common_name": "Florida Cottonmouth",
                "scientific_display_name": "Agkistrodon conanti",
                "scientific_name_slug": "agkistrodon-conanti",
                "category": "reptile_amphibian",
                "habitat_type": "both",
                "native_status": "native",
            }
        ),
        _fake_response(
            {
                "is_wildlife": True,
                "valid_in_region": False,
                "rejection_reason": "Emperor Penguins do not live in Southwest Florida.",
            }
        ),
    ]

    client = GeminiWildlifeClient(genai_client=mock_genai)

    valid = client.validate_manual_species(
        species_input="cottonmouth",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )
    assert valid.valid_in_region is True
    assert valid.scientific_name_slug == "agkistrodon-conanti"
    assert valid.scientific_display_name == "Agkistrodon conanti"
    assert valid.category == "reptile_amphibian"

    invalid = client.validate_manual_species(
        species_input="Emperor Penguin",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )
    assert invalid.valid_in_region is False
    assert "Southwest Florida" in (invalid.rejection_reason or "")


def test_identify_raises_domain_error_on_malformed_response() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = SimpleNamespace(text="not json", parsed=None)

    client = GeminiWildlifeClient(genai_client=mock_genai)
    with pytest.raises(GeminiClientError):
        client.identify_wildlife_image(
            image_bytes=b"bad",
            mime_type="image/jpeg",
            region_display_name="Southwest Florida",
            region_id="swfl",
        )


def test_default_model_and_thinking_config_without_temperature() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.return_value = _fake_response(
        {
            "is_wildlife": True,
            "valid_in_region": True,
            "common_name": "Florida Cottonmouth",
            "scientific_display_name": "Agkistrodon conanti",
            "scientific_name_slug": "agkistrodon-conanti",
            "category": "reptile_amphibian",
            "habitat_type": "both",
            "native_status": "native",
        }
    )

    client = GeminiWildlifeClient(genai_client=mock_genai)
    assert client.model == DEFAULT_GEMINI_MODEL == "gemini-3.8-flash"

    client.validate_manual_species(
        species_input="cottonmouth",
        region_display_name="Southwest Florida",
        region_id="swfl",
    )

    call_kwargs = mock_genai.models.generate_content.call_args.kwargs
    assert call_kwargs["model"] == "gemini-3.8-flash"
    cfg = call_kwargs["config"]
    assert cfg.temperature is None
    assert cfg.thinking_config is not None
    assert cfg.thinking_config.thinking_level == types.ThinkingLevel.LOW


@mock_aws
def test_from_settings_uses_configured_gemini_model() -> None:
    clear_api_key_cache()
    ssm = boto3.client("ssm", region_name="us-east-1")
    ssm.put_parameter(
        Name="/schoolhouse-rock-prod/gemini-api-key",
        Value="secret-gemini-key-456",
        Type="SecureString",
    )
    settings = Settings(
        environment="prod",
        aws_region="us-east-1",
        gemini_api_key_ssm_param="/schoolhouse-rock-prod/gemini-api-key",
        regions_table="r",
        species_table="s",
        region_species_table="rs",
        user_unlocks_table="uu",
        user_sightings_table="us",
        photos_bucket="b",
        gemini_model="gemini-3.5-flash-lite",
    )

    client = GeminiWildlifeClient.from_settings(settings, ssm_client=ssm)
    assert client.model == "gemini-3.5-flash-lite"

    override = GeminiWildlifeClient.from_settings(settings, ssm_client=ssm, model="gemini-3.8-flash")
    assert override.model == "gemini-3.8-flash"
    clear_api_key_cache()


class _GroundedFact(BaseModel):
    summary: str


def test_generate_grounded_json_sends_schema_and_uses_repair_fallback() -> None:
    mock_genai = MagicMock()
    mock_genai.models.generate_content.side_effect = [
        SimpleNamespace(
            text="Common snook are estuarine gamefish.",
            parsed=None,
            candidates=[
                SimpleNamespace(
                    grounding_metadata=SimpleNamespace(
                        grounding_chunks=[
                            SimpleNamespace(web=SimpleNamespace(title="FWC", uri="https://myfwc.com/snook"))
                        ]
                    )
                )
            ],
        ),
        _fake_response({"summary": "Estuarine gamefish"}),
    ]

    client = GeminiWildlifeClient(genai_client=mock_genai)
    parsed, citations = client.generate_grounded_json(
        prompt="Research Common Snook",
        schema_cls=_GroundedFact,
    )

    assert parsed == _GroundedFact(summary="Estuarine gamefish")
    assert citations == [{"title": "FWC", "url": "https://myfwc.com/snook"}]
    assert mock_genai.models.generate_content.call_count == 2

    primary_cfg = mock_genai.models.generate_content.call_args_list[0].kwargs["config"]
    assert primary_cfg.tools is not None and len(primary_cfg.tools) == 1
    assert primary_cfg.response_mime_type == "application/json"
    assert primary_cfg.response_schema is _GroundedFact
    assert primary_cfg.temperature is None
    assert primary_cfg.thinking_config.thinking_level == types.ThinkingLevel.LOW

    repair_cfg = mock_genai.models.generate_content.call_args_list[1].kwargs["config"]
    assert repair_cfg.response_mime_type == "application/json"
    assert repair_cfg.response_schema is _GroundedFact
    assert repair_cfg.temperature is None
    assert repair_cfg.thinking_config.thinking_level == types.ThinkingLevel.LOW
