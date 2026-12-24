"""Environment-backed runtime settings for Wildlife Dex Lambda handlers."""

from __future__ import annotations

import os
from dataclasses import dataclass

DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"


@dataclass(frozen=True, slots=True)
class Settings:
    """Runtime configuration populated via Lambda environment variables."""

    environment: str
    aws_region: str
    gemini_api_key_ssm_param: str
    regions_table: str
    species_table: str
    region_species_table: str
    user_unlocks_table: str
    user_sightings_table: str
    photos_bucket: str
    gemini_model: str = DEFAULT_GEMINI_MODEL

    @classmethod
    def from_env(cls) -> Settings:
        raw_model = os.getenv("GEMINI_MODEL", "").strip()
        return cls(
            environment=os.getenv("ENVIRONMENT", "prod"),
            aws_region=os.getenv("AWS_REGION", "us-east-1"),
            gemini_api_key_ssm_param=os.getenv(
                "GEMINI_API_KEY_SSM_PARAM",
                "/schoolhouse-rock-prod/gemini-api-key",
            ),
            regions_table=os.getenv("REGIONS_TABLE", ""),
            species_table=os.getenv("SPECIES_TABLE", ""),
            region_species_table=os.getenv("REGION_SPECIES_TABLE", ""),
            user_unlocks_table=os.getenv("USER_UNLOCKS_TABLE", ""),
            user_sightings_table=os.getenv("USER_SIGHTINGS_TABLE", ""),
            photos_bucket=os.getenv("PHOTOS_BUCKET", ""),
            gemini_model=raw_model or DEFAULT_GEMINI_MODEL,
        )
