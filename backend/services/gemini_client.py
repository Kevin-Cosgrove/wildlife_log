"""Gemini Developer API client (google-genai SDK) with SSM SecureString key caching."""

from __future__ import annotations

import json
import re
from typing import Any, Literal, TypeVar

import boto3
from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

from shared.config import DEFAULT_GEMINI_MODEL, Settings

DEFAULT_THINKING_CONFIG = types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW)

WildlifeCategory = Literal[
    "fish",
    "reptile_amphibian",
    "mammal",
    "bird",
    "invertebrate",
]
HabitatType = Literal["land", "water", "both"]
NativeStatus = Literal["native", "invasive", "migratory"]

_SSM_KEY_CACHE: dict[str, str] = {}
_TOKEN_RE = re.compile(r"[a-z]+")
_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)

TModel = TypeVar("TModel", bound=BaseModel)


class GeminiClientError(RuntimeError):
    """Raised when SSM key loading or Gemini API invocation fails."""


def clear_api_key_cache() -> None:
    """Clear the cold-start SSM API key cache (primarily for unit tests)."""
    _SSM_KEY_CACHE.clear()


def normalize_scientific_name(raw_name: str) -> str:
    """Normalize a scientific name into a canonical species-level binomial slug.

    Examples:
        "Centropomus undecimalis" -> "centropomus-undecimalis"
        "Trichechus manatus latirostris" -> "trichechus-manatus"
        "centropomus_undecimalis" -> "centropomus-undecimalis"
    """
    cleaned = raw_name.strip().lower()
    tokens = _TOKEN_RE.findall(cleaned)
    if len(tokens) >= 2:
        return f"{tokens[0]}-{tokens[1]}"
    if len(tokens) == 1:
        return tokens[0]
    return ""


def format_scientific_display_name(raw_name: str) -> str:
    """Format a scientific name or slug into standard 'Genus species' casing."""
    slug = normalize_scientific_name(raw_name)
    parts = [p for p in slug.split("-") if p]
    if len(parts) >= 2:
        return f"{parts[0].capitalize()} {parts[1]}"
    if len(parts) == 1:
        return parts[0].capitalize()
    return raw_name.strip()


def load_gemini_api_key(
    param_name: str,
    *,
    aws_region: str = "us-east-1",
    ssm_client: Any = None,
    force_refresh: bool = False,
) -> str:
    """Load the Gemini API key SecureString from SSM Parameter Store with cold-start caching."""
    cache_key = f"{aws_region}:{param_name}"
    if not force_refresh and cache_key in _SSM_KEY_CACHE:
        return _SSM_KEY_CACHE[cache_key]

    client = ssm_client if ssm_client is not None else boto3.client("ssm", region_name=aws_region)
    try:
        resp = client.get_parameter(Name=param_name, WithDecryption=True)
    except Exception as exc:  # pragma: no cover - wrapped into domain error
        raise GeminiClientError(f"Failed to load Gemini API key from SSM '{param_name}': {exc}") from exc

    value = str((resp.get("Parameter") or {}).get("Value") or "").strip()
    if not value:
        raise GeminiClientError(f"SSM parameter '{param_name}' returned an empty Gemini API key.")

    _SSM_KEY_CACHE[cache_key] = value
    return value


class SpeciesCandidate(BaseModel):
    """Single AI wildlife identification candidate."""

    common_name: str = Field(min_length=1, max_length=120)
    scientific_display_name: str = Field(min_length=1, max_length=120)
    scientific_name_slug: str = Field(default="")
    confidence: float = Field(ge=0.0, le=1.0)
    category: WildlifeCategory
    habitat_type: HabitatType
    brief_distinguishing_note: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def _normalize_names(self) -> SpeciesCandidate:
        source = self.scientific_display_name or self.scientific_name_slug
        slug = normalize_scientific_name(source)
        if not slug and self.scientific_name_slug:
            slug = normalize_scientific_name(self.scientific_name_slug)
        if not slug:
            raise ValueError("Candidate must include a valid binomial scientific name.")
        self.scientific_name_slug = slug
        self.scientific_display_name = format_scientific_display_name(slug)
        self.common_name = self.common_name.strip()
        self.brief_distinguishing_note = self.brief_distinguishing_note.strip()
        return self


class IdentificationResult(BaseModel):
    """Structured Gemini Vision response for wildlife identification."""

    is_wildlife: bool
    valid_in_region: bool
    rejection_reason: str | None = None
    candidates: list[SpeciesCandidate] = Field(default_factory=list)

    @model_validator(mode="after")
    def _enforce_consistency(self) -> IdentificationResult:
        if not self.is_wildlife:
            self.valid_in_region = False
        if not self.valid_in_region:
            self.candidates = []
            if not self.rejection_reason or not self.rejection_reason.strip():
                self.rejection_reason = (
                    "No valid wildlife species for this region was detected in the photo."
                )
        else:
            # Keep at most 1 top match + 3 runner-ups, deduplicated by scientific_name_slug
            deduped: list[SpeciesCandidate] = []
            seen: set[str] = set()
            for cand in sorted(self.candidates, key=lambda c: c.confidence, reverse=True):
                if cand.scientific_name_slug in seen:
                    continue
                seen.add(cand.scientific_name_slug)
                deduped.append(cand)
                if len(deduped) == 4:
                    break
            self.candidates = deduped
            if not self.candidates:
                self.valid_in_region = False
                self.rejection_reason = (
                    self.rejection_reason
                    or "Could not confidently identify a wildlife species in this photo."
                )
        return self


class ManualSpeciesValidationResult(BaseModel):
    """Structured Gemini validation result for a manually entered species override."""

    is_wildlife: bool
    valid_in_region: bool
    rejection_reason: str | None = None
    common_name: str | None = None
    scientific_display_name: str | None = None
    scientific_name_slug: str | None = None
    category: WildlifeCategory | None = None
    habitat_type: HabitatType | None = None
    native_status: NativeStatus | None = None

    @field_validator("common_name", "rejection_reason", mode="before")
    @classmethod
    def _strip_optional(cls, value: Any) -> Any:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @model_validator(mode="after")
    def _normalize_valid_species(self) -> ManualSpeciesValidationResult:
        if not self.is_wildlife:
            self.valid_in_region = False
        if not self.valid_in_region:
            if not self.rejection_reason:
                self.rejection_reason = (
                    "That species is not recognized as wild wildlife occurring in this region."
                )
            return self

        raw_sci = self.scientific_display_name or self.scientific_name_slug or ""
        slug = normalize_scientific_name(raw_sci)
        if not slug or "-" not in slug or not self.common_name or not self.category or not self.habitat_type:
            raise ValueError(
                "Valid manual species response must include common_name, binomial scientific name, category, and habitat_type."
            )
        self.scientific_name_slug = slug
        self.scientific_display_name = format_scientific_display_name(slug)
        if self.native_status is None:
            self.native_status = "native"
        return self


def _extract_json_text(raw_text: str) -> str:
    cleaned = _FENCE_RE.sub("", raw_text.strip()).strip()
    if cleaned.startswith("{") and cleaned.endswith("}"):
        return cleaned
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


def _extract_grounding_citations(response: Any) -> list[dict[str, str]]:
    """Extract deduplicated {title, url} citations from Gemini grounding_metadata."""
    citations: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    candidates = getattr(response, "candidates", None) or []
    for cand in candidates:
        metadata = getattr(cand, "grounding_metadata", None)
        if metadata is None:
            continue
        chunks = getattr(metadata, "grounding_chunks", None) or []
        for chunk in chunks:
            web = getattr(chunk, "web", None)
            if web is None and isinstance(chunk, dict):
                web = chunk.get("web")
            if web is None:
                continue
            url = (getattr(web, "uri", None) if not isinstance(web, dict) else web.get("uri")) or ""
            title = (getattr(web, "title", None) if not isinstance(web, dict) else web.get("title")) or ""
            url = str(url).strip()
            title = str(title).strip() or url
            if not url or url in seen_urls:
                continue
            seen_urls.add(url)
            citations.append({"title": title, "url": url})
    return citations


class GeminiWildlifeClient:
    """High-level Gemini Developer API wrapper for identification, validation, and grounded enrichment."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        genai_client: Any = None,
        model: str = DEFAULT_GEMINI_MODEL,
    ) -> None:
        if genai_client is not None:
            self._client = genai_client
        elif api_key:
            self._client = genai.Client(api_key=api_key)
        else:
            raise GeminiClientError("Either api_key or genai_client must be provided.")
        self.model = model.strip() if isinstance(model, str) and model.strip() else DEFAULT_GEMINI_MODEL

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        ssm_client: Any = None,
        model: str | None = None,
    ) -> GeminiWildlifeClient:
        api_key = load_gemini_api_key(
            settings.gemini_api_key_ssm_param,
            aws_region=settings.aws_region,
            ssm_client=ssm_client,
        )
        resolved_model = (model or settings.gemini_model or DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
        return cls(api_key=api_key, model=resolved_model)

    def _parse_structured(self, response: Any, schema_cls: type[TModel]) -> TModel:
        parsed = getattr(response, "parsed", None)
        if isinstance(parsed, schema_cls):
            return parsed
        if isinstance(parsed, dict):
            return schema_cls.model_validate(parsed)
        text = getattr(response, "text", None)
        if not isinstance(text, str) or not text.strip():
            raise GeminiClientError("Gemini returned an empty response body.")
        return schema_cls.model_validate_json(_extract_json_text(text))

    def identify_wildlife_image(
        self,
        *,
        image_bytes: bytes,
        mime_type: str,
        region_display_name: str,
        region_id: str,
    ) -> IdentificationResult:
        """Analyze a photo with Gemini Vision and validate regional wildlife occurrence."""
        prompt = (
            f"You are a wildlife biologist helping a field naturalist log sightings in {region_display_name} "
            f"(region_id: {region_id}).\n"
            "Analyze the attached image and return JSON matching the response schema:\n"
            "1. Determine if the subject is a wild animal (is_wildlife). Domestic pets (dogs, cats, livestock), "
            "humans, plants, boats, docks, or inanimate objects MUST have is_wildlife=false and valid_in_region=false.\n"
            f"2. If it is wild wildlife, determine whether this species naturally occurs in {region_display_name} "
            "(native, seasonal migratory, or established invasive population). Wild animals not found in "
            f"{region_display_name} (e.g., Polar Bear, African Lion) MUST have is_wildlife=true and valid_in_region=false.\n"
            "3. When valid_in_region is false, provide a friendly, concise rejection_reason explaining why the photo "
            f"cannot be logged in {region_display_name}, and return an empty candidates list.\n"
            "4. When valid_in_region is true, return the top match plus up to 3 plausible regional lookalike runner-ups "
            "(1 to 4 candidates total, ordered by confidence descending).\n"
            "5. ALWAYS use standard species-level binomial scientific names ('Genus species', no subspecies) "
            "and matching lowercase hyphenated scientific_name_slug ('genus-species').\n"
            "6. category must be one of: fish, reptile_amphibian, mammal, bird, invertebrate. "
            "habitat_type must be one of: land, water, both."
        )

        try:
            response = self._client.models.generate_content(
                model=self.model,
                contents=[
                    types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                    prompt,
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=IdentificationResult,
                    thinking_config=DEFAULT_THINKING_CONFIG,
                ),
            )
            return self._parse_structured(response, IdentificationResult)
        except ValidationError as exc:
            raise GeminiClientError(f"Invalid identification response from Gemini: {exc}") from exc
        except GeminiClientError:
            raise
        except Exception as exc:
            raise GeminiClientError(f"Gemini identification request failed: {exc}") from exc

    def validate_manual_species(
        self,
        *,
        species_input: str,
        region_display_name: str,
        region_id: str,
    ) -> ManualSpeciesValidationResult:
        """Validate and normalize a manually entered species name for the active region."""
        cleaned_input = species_input.strip()
        prompt = (
            f"A user manually entered the wildlife name: \"{cleaned_input}\" for region {region_display_name} "
            f"(region_id: {region_id}).\n"
            "Determine if this refers to a real wild animal species (not a domestic pet, fictional creature, or non-animal) "
            f"that occurs in {region_display_name} as a native, migratory, or established invasive species.\n"
            "If invalid or out of region, set valid_in_region=false and explain politely in rejection_reason.\n"
            "If valid, normalize to its standard species-level binomial scientific name ('Genus species', no subspecies), "
            "lowercase hyphenated scientific_name_slug ('genus-species'), standard common_name, category "
            "(fish | reptile_amphibian | mammal | bird | invertebrate), habitat_type (land | water | both), "
            "and native_status (native | invasive | migratory)."
        )

        try:
            response = self._client.models.generate_content(
                model=self.model,
                contents=[prompt],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ManualSpeciesValidationResult,
                    thinking_config=DEFAULT_THINKING_CONFIG,
                ),
            )
            return self._parse_structured(response, ManualSpeciesValidationResult)
        except ValidationError as exc:
            raise GeminiClientError(f"Invalid manual species validation response: {exc}") from exc
        except GeminiClientError:
            raise
        except Exception as exc:
            raise GeminiClientError(f"Gemini manual species validation failed: {exc}") from exc

    def generate_grounded_json(
        self,
        *,
        prompt: str,
        schema_cls: type[TModel],
    ) -> tuple[TModel, list[dict[str, str]]]:
        """Run a Google Search-grounded Gemini query and validate the returned JSON with Pydantic.

        Performs at most one fast JSON-repair retry if the grounded response is not clean JSON.
        """
        google_search_tool = types.Tool(google_search=types.GoogleSearch())
        try:
            response = self._client.models.generate_content(
                model=self.model,
                contents=[prompt],
                config=types.GenerateContentConfig(
                    tools=[google_search_tool],
                    response_mime_type="application/json",
                    response_schema=schema_cls,
                    thinking_config=DEFAULT_THINKING_CONFIG,
                ),
            )
        except Exception as exc:
            raise GeminiClientError(f"Gemini grounded search request failed: {exc}") from exc

        citations = _extract_grounding_citations(response)
        raw_text = getattr(response, "text", None) or ""

        try:
            parsed = self._parse_structured(response, schema_cls)
            return parsed, citations
        except (GeminiClientError, ValidationError, ValueError, json.JSONDecodeError):
            # Single fast JSON-repair pass preserving the already-grounded facts
            repair_prompt = (
                "Convert the following grounded wildlife notes into valid JSON strictly matching the schema. "
                "Do not invent facts not present in the notes.\n\n"
                f"{raw_text}"
            )
            try:
                repair_response = self._client.models.generate_content(
                    model=self.model,
                    contents=[repair_prompt],
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=schema_cls,
                        thinking_config=DEFAULT_THINKING_CONFIG,
                    ),
                )
                parsed = self._parse_structured(repair_response, schema_cls)
                return parsed, citations
            except Exception as exc:
                raise GeminiClientError(
                    f"Failed to validate grounded Gemini JSON response: {exc}"
                ) from exc
