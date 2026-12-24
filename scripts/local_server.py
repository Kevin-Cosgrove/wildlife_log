#!/usr/bin/env python3
"""Local HTTP development server for Wildlife Dex.

Runs the real AWS Lambda handlers against in-process Moto DynamoDB tables seeded
with data/regions/swfl.json, a local HTTP S3 blob store with working presigned
PUT/GET URLs, local JWT auth endpoints mirroring Cognito flows, and either the
real GeminiWildlifeClient (when GEMINI_API_KEY is set) or a deterministic local
wildlife AI simulator for offline end-to-end testing.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import boto3
from botocore.exceptions import ClientError
from moto import mock_aws
from pydantic import BaseModel

from handlers import dex as dex_handler
from handlers import identify as identify_handler
from handlers import me as me_handler
from handlers import regions as regions_handler
from handlers import sightings as sightings_handler
from handlers import sightings_map as sightings_map_handler
from handlers import species_detail as species_detail_handler
from handlers import uploads as uploads_handler
from scripts.seed_region import load_json, seed_catalog_to_dynamodb, validate_catalog
from services.enrichment import (
    Citation,
    CombinedSpeciesFacts,
    GlobalSpeciesFacts,
    RegionalSpeciesFacts,
)
from services.gemini_client import (
    GeminiWildlifeClient,
    IdentificationResult,
    ManualSpeciesValidationResult,
    SpeciesCandidate,
    format_scientific_display_name,
    normalize_scientific_name,
)
from shared.config import DEFAULT_GEMINI_MODEL, Settings

JWT_SECRET = secrets.token_hex(32)
AWS_REGION = "us-east-1"
BUCKET_NAME = "wildlife-dex-local-photos"

TABLE_NAMES = {
    "regions": "wildlife-dex-local-regions",
    "species": "wildlife-dex-local-species",
    "region_species": "wildlife-dex-local-region-species",
    "user_unlocks": "wildlife-dex-local-user-unlocks",
    "user_sightings": "wildlife-dex-local-user-sightings",
}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode((text + pad).encode("ascii"))


def issue_jwt(user_id: str, email: str, ttl_seconds: int = 86400) -> str:
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    now = int(time.time())
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": user_id,
                "email": email,
                "cognito:username": email,
                "iat": now,
                "exp": now + ttl_seconds,
            }
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = _b64url_encode(hmac.new(JWT_SECRET.encode("ascii"), signing_input, hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def verify_jwt(token: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(JWT_SECRET.encode("ascii"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    if int(payload.get("exp", 0)) < int(time.time()):
        return None
    return payload


class LocalAuthStore:
    """In-memory user store emulating Cognito invite-only sign-in, first-login challenge, and reset."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.users: dict[str, dict[str, Any]] = {
            "field@example.com": {
                "user_id": "local-user-field-001",
                "email": "field@example.com",
                "password": "FieldPass123",
                "force_change_password": False,
            },
            "invited@example.com": {
                "user_id": "local-user-invited-002",
                "email": "invited@example.com",
                "password": "TempPass123",
                "force_change_password": True,
            },
            "angler2@example.com": {
                "user_id": "local-user-angler-003",
                "email": "angler2@example.com",
                "password": "AnglerPass123",
                "force_change_password": False,
            },
        }
        self.challenges: dict[str, str] = {}
        self.reset_codes: dict[str, str] = {}

    def _build_session(self, user: dict[str, Any]) -> dict[str, Any]:
        token = issue_jwt(user["user_id"], user["email"])
        return {
            "idToken": token,
            "accessToken": token,
            "userId": user["user_id"],
            "email": user["email"],
        }

    def sign_in(self, email: str, password: str) -> tuple[int, dict[str, Any]]:
        norm = email.strip().lower()
        with self._lock:
            user = self.users.get(norm)
            if not user or user["password"] != password:
                return 401, {"error": {"code": "INVALID_CREDENTIALS", "message": "Invalid credentials."}}
            if user["force_change_password"]:
                challenge = secrets.token_urlsafe(24)
                self.challenges[challenge] = norm
                return 200, {
                    "status": "NEW_PASSWORD_REQUIRED",
                    "email": norm,
                    "challenge": challenge,
                }
            return 200, {
                "status": "AUTHENTICATED",
                "session": self._build_session(user),
            }

    def complete_new_password(self, challenge: str, new_password: str) -> tuple[int, dict[str, Any]]:
        if len(new_password) < 8 or not re.search(r"[a-z]", new_password) or not re.search(r"[A-Z]", new_password) or not re.search(r"[0-9]", new_password):
            return 400, {
                "error": {
                    "code": "INVALID_PASSWORD",
                    "message": "Password must be at least 8 characters and include uppercase, lowercase, and a number.",
                }
            }
        with self._lock:
            email = self.challenges.pop(challenge, None)
            if not email or email not in self.users:
                return 400, {"error": {"code": "EXPIRED_CHALLENGE", "message": "Password challenge expired."}}
            user = self.users[email]
            user["password"] = new_password
            user["force_change_password"] = False
            return 200, {"session": self._build_session(user)}

    def forgot_password(self, email: str) -> tuple[int, dict[str, Any]]:
        norm = email.strip().lower()
        with self._lock:
            if norm not in self.users:
                return 404, {"error": {"code": "USER_NOT_FOUND", "message": "Account not found."}}
            self.reset_codes[norm] = "123456"
            return 200, {"sent": True, "dev_code_hint": "123456"}

    def confirm_forgot_password(self, email: str, code: str, new_password: str) -> tuple[int, dict[str, Any]]:
        norm = email.strip().lower()
        if len(new_password) < 8 or not re.search(r"[a-z]", new_password) or not re.search(r"[A-Z]", new_password) or not re.search(r"[0-9]", new_password):
            return 400, {"error": {"code": "INVALID_PASSWORD", "message": "Password does not meet requirements."}}
        with self._lock:
            expected = self.reset_codes.get(norm)
            if not expected or expected != code.strip():
                return 400, {"error": {"code": "INVALID_CODE", "message": "Invalid verification code."}}
            self.reset_codes.pop(norm, None)
            user = self.users[norm]
            user["password"] = new_password
            user["force_change_password"] = False
            return 200, {"updated": True}


class LocalS3Client:
    """In-memory S3-compatible client that issues real localhost HTTP presigned PUT/GET URLs."""

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")
        self._lock = threading.Lock()
        self._objects: dict[tuple[str, str], dict[str, Any]] = {}

    def generate_presigned_url(
        self,
        ClientMethod: str,
        Params: dict[str, Any],
        ExpiresIn: int = 300,
    ) -> str:
        bucket = Params["Bucket"]
        key = Params["Key"]
        op = "put" if ClientMethod == "put_object" else "get"
        exp = int(time.time()) + int(ExpiresIn)
        sig = hmac.new(
            JWT_SECRET.encode("ascii"),
            f"{op}:{bucket}:{key}:{exp}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:24]
        return f"{self.base_url}/__s3/{bucket}/{key}?op={op}&exp={exp}&sig={sig}"

    def verify_presigned(self, op: str, bucket: str, key: str, exp_str: str, sig: str) -> bool:
        try:
            exp = int(exp_str)
        except ValueError:
            return False
        if exp < int(time.time()):
            return False
        expected = hmac.new(
            JWT_SECRET.encode("ascii"),
            f"{op}:{bucket}:{key}:{exp}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:24]
        return hmac.compare_digest(expected, sig)

    def put_object(self, Bucket: str, Key: str, Body: bytes, ContentType: str = "application/octet-stream") -> dict[str, Any]:
        with self._lock:
            self._objects[(Bucket, Key)] = {
                "Body": bytes(Body),
                "ContentType": ContentType,
            }
        return {"ETag": hashlib.md5(Body).hexdigest()}

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        with self._lock:
            record = self._objects.get((Bucket, Key))
        if record is None:
            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": f"The specified key does not exist: {Key}"}},
                "GetObject",
            )
        return {
            "Body": io.BytesIO(record["Body"]),
            "ContentType": record["ContentType"],
        }

    def delete_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        with self._lock:
            self._objects.pop((Bucket, Key), None)
        return {}

    def list_keys(self, prefix: str = "") -> list[str]:
        with self._lock:
            return sorted(k for (_, k) in self._objects.keys() if k.startswith(prefix))


class LocalGeminiWildlifeClient:
    """Deterministic offline wildlife AI simulator matching GeminiWildlifeClient."""

    def __init__(self, catalog_species: list[dict[str, Any]]) -> None:
        self._lock = threading.Lock()
        self.scenario = "snook"
        self.identify_calls = 0
        self.manual_validation_calls = 0
        self.enrichment_calls = 0
        self.by_slug: dict[str, dict[str, Any]] = {
            sp["scientific_name"]: sp for sp in catalog_species
        }
        self.by_common: dict[str, dict[str, Any]] = {
            re.sub(r"[^a-z0-9]+", " ", sp["common_name"].strip().lower()).strip(): sp
            for sp in catalog_species
        }

    def set_scenario(self, name: str) -> None:
        with self._lock:
            self.scenario = name

    def stats(self) -> dict[str, Any]:
        with self._lock:
            return {
                "scenario": self.scenario,
                "identify_calls": self.identify_calls,
                "manual_validation_calls": self.manual_validation_calls,
                "enrichment_calls": self.enrichment_calls,
            }

    def identify_wildlife_image(
        self,
        *,
        image_bytes: bytes,
        mime_type: str,
        region_display_name: str,
        region_id: str,
    ) -> IdentificationResult:
        with self._lock:
            self.identify_calls += 1
            scenario = self.scenario

        if scenario == "polar_bear":
            return IdentificationResult(
                is_wildlife=True,
                valid_in_region=False,
                rejection_reason=(
                    f"Polar Bears (Ursus maritimus) are Arctic mammals and do not occur naturally in {region_display_name}."
                ),
                candidates=[],
            )
        if scenario == "pet_dog":
            return IdentificationResult(
                is_wildlife=False,
                valid_in_region=False,
                rejection_reason=(
                    f"This photo shows a domestic pet rather than wild {region_display_name} wildlife."
                ),
                candidates=[],
            )
        if scenario == "rattlesnake":
            return IdentificationResult(
                is_wildlife=True,
                valid_in_region=True,
                candidates=[
                    SpeciesCandidate(
                        common_name="Eastern Diamondback Rattlesnake",
                        scientific_display_name="Crotalus adamanteus",
                        confidence=0.93,
                        category="reptile_amphibian",
                        habitat_type="land",
                        brief_distinguishing_note="Dark diamond pattern with light borders and a segmented tail rattle.",
                    ),
                    SpeciesCandidate(
                        common_name="Florida Cottonmouth",
                        scientific_display_name="Agkistrodon conanti",
                        confidence=0.61,
                        category="reptile_amphibian",
                        habitat_type="both",
                        brief_distinguishing_note="Heavy-bodied semi-aquatic pit viper with dark facial band and pale mouth lining.",
                    ),
                ],
            )
        if scenario == "bonus_caracara":
            return IdentificationResult(
                is_wildlife=True,
                valid_in_region=True,
                candidates=[
                    SpeciesCandidate(
                        common_name="Crested Caracara",
                        scientific_display_name="Caracara plancus",
                        confidence=0.91,
                        category="bird",
                        habitat_type="land",
                        brief_distinguishing_note="Striking black cap, bright orange-red facial skin, and long yellow legs.",
                    ),
                    SpeciesCandidate(
                        common_name="Red-shouldered Hawk",
                        scientific_display_name="Buteo lineatus",
                        confidence=0.58,
                        category="bird",
                        habitat_type="land",
                        brief_distinguishing_note="Warm rufous barring on chest and black-and-white banded tail.",
                    ),
                ],
            )
        if scenario == "iguana":
            return IdentificationResult(
                is_wildlife=True,
                valid_in_region=True,
                candidates=[
                    SpeciesCandidate(
                        common_name="Green Iguana",
                        scientific_display_name="Iguana iguana",
                        confidence=0.95,
                        category="reptile_amphibian",
                        habitat_type="land",
                        brief_distinguishing_note="Large subtympanic scale below the ear, dorsal crest spines, and banded tail.",
                    ),
                ],
            )

        # Default scenario: "snook" (seeded water fish with runner-ups)
        return IdentificationResult(
            is_wildlife=True,
            valid_in_region=True,
            candidates=[
                SpeciesCandidate(
                    common_name="Common Snook",
                    scientific_display_name="Centropomus undecimalis",
                    confidence=0.94,
                    category="fish",
                    habitat_type="water",
                    brief_distinguishing_note="Distinctive jet-black lateral line running straight to the forked tail and sloping forehead.",
                ),
                SpeciesCandidate(
                    common_name="Red Drum",
                    scientific_display_name="Sciaenops ocellatus",
                    confidence=0.77,
                    category="fish",
                    habitat_type="water",
                    brief_distinguishing_note="Copper-bronze back with one or more prominent black ocellated spots near the tail base.",
                ),
                SpeciesCandidate(
                    common_name="Spotted Seatrout",
                    scientific_display_name="Cynoscion nebulosus",
                    confidence=0.54,
                    category="fish",
                    habitat_type="water",
                    brief_distinguishing_note="Silvery flanks with dark round spots on the upper back, dorsal fin, and tail.",
                ),
            ],
        )

    def validate_manual_species(
        self,
        *,
        species_input: str,
        region_display_name: str,
        region_id: str,
    ) -> ManualSpeciesValidationResult:
        with self._lock:
            self.manual_validation_calls += 1

        norm_text = re.sub(r"[^a-z0-9]+", " ", species_input.strip().lower()).strip()
        slug = normalize_scientific_name(species_input)

        # Explicitly reject out-of-region or non-wildlife examples
        rejected_terms = ("polar bear", "ursus maritimus", "lion", "penguin", "dog", "cat", "unicorn", "dragon", "boat")
        if any(term in norm_text for term in rejected_terms):
            is_wild = any(t in norm_text for t in ("polar bear", "ursus maritimus", "lion", "penguin"))
            return ManualSpeciesValidationResult(
                is_wildlife=is_wild,
                valid_in_region=False,
                rejection_reason=(
                    f"'{species_input.strip()}' does not naturally occur as wild wildlife in {region_display_name}."
                ),
            )

        # Check seeded catalog by slug or common name
        matched = self.by_slug.get(slug) or self.by_common.get(norm_text)
        if matched:
            return ManualSpeciesValidationResult(
                is_wildlife=True,
                valid_in_region=True,
                common_name=matched["common_name"],
                scientific_display_name=matched["scientific_display_name"],
                scientific_name_slug=matched["scientific_name"],
                category=matched["category"],
                habitat_type=matched["habitat_type"],
                native_status=matched["native_status"],
            )

        # Known bonus SWFL species for manual override testing
        bonus_known: dict[str, dict[str, str]] = {
            "crested caracara": {
                "common_name": "Crested Caracara",
                "scientific_display_name": "Caracara plancus",
                "category": "bird",
                "habitat_type": "land",
                "native_status": "native",
            },
            "caracara plancus": {
                "common_name": "Crested Caracara",
                "scientific_display_name": "Caracara plancus",
                "category": "bird",
                "habitat_type": "land",
                "native_status": "native",
            },
            "florida scrub jay": {
                "common_name": "Florida Scrub-Jay",
                "scientific_display_name": "Aphelocoma coerulescens",
                "category": "bird",
                "habitat_type": "land",
                "native_status": "native",
            },
            "aphelocoma coerulescens": {
                "common_name": "Florida Scrub-Jay",
                "scientific_display_name": "Aphelocoma coerulescens",
                "category": "bird",
                "habitat_type": "land",
                "native_status": "native",
            },
        }
        if norm_text in bonus_known:
            info = bonus_known[norm_text]
            return ManualSpeciesValidationResult(
                is_wildlife=True,
                valid_in_region=True,
                common_name=info["common_name"],
                scientific_display_name=info["scientific_display_name"],
                category=info["category"],  # type: ignore[arg-type]
                habitat_type=info["habitat_type"],  # type: ignore[arg-type]
                native_status=info["native_status"],  # type: ignore[arg-type]
            )

        return ManualSpeciesValidationResult(
            is_wildlife=False,
            valid_in_region=False,
            rejection_reason=f"Could not verify '{species_input.strip()}' as a wild species in {region_display_name}.",
        )

    def generate_grounded_json(
        self,
        *,
        prompt: str,
        schema_cls: type[BaseModel],
    ) -> tuple[Any, list[dict[str, str]]]:
        with self._lock:
            self.enrichment_calls += 1

        # Extract common name & scientific display name from prompt: "for {common} ({sci})"
        match = re.search(r"for ([^(\n]+?)\s*\(([^)\n]+)\)", prompt)
        common_name = match.group(1).strip() if match else "Coastal Wildlife"
        sci_display = match.group(2).strip() if match else "Genus species"
        slug = normalize_scientific_name(sci_display)

        catalog_entry = self.by_slug.get(slug) or {}
        native_status = str(catalog_entry.get("native_status") or "native")

        hazardous_slugs = {
            "crotalus-adamanteus",
            "agkistrodon-conanti",
            "micrurus-fulvius",
            "sistrurus-miliarius",
            "pterois-volitans",
            "alligator-mississippiensis",
            "crocodylus-acutus",
        }
        is_hazardous = slug in hazardous_slugs

        if slug == "crotalus-adamanteus":
            facts_data = {
                "common_name": "Eastern Diamondback Rattlesnake",
                "scientific_display_name": "Crotalus adamanteus",
                "size_summary": "3–6 ft (0.9–1.8 m); record over 7 ft",
                "weight_summary": "4–10 lbs (1.8–4.5 kg)",
                "blurb": (
                    "North America's largest venomous snake, recognized by dark diamond blotches bordered in cream and a prominent tail rattle. "
                    "An ambush predator of pine flatwoods and coastal scrub that plays a vital role controlling rodent populations."
                ),
                "safety_note": (
                    "Highly venomous pit viper. Keep at least 6–10 feet away, never attempt to handle or provoke, and call FWC-permitted wildlife removers if relocation is needed."
                ),
                "is_venomous_or_hazardous": True,
                "native_status": "native",
                "regional_habitat": (
                    "Found across Southwest Florida pine flatwoods, palmetto scrub, coastal dunes, and dry upland hammocks near gopher tortoise burrows."
                ),
                "regulation_note": (
                    "Native Florida wildlife; check FWC regulations regarding possession and harvest limits. Protected within all Florida state parks and refuges."
                ),
            }
        elif slug == "iguana-iguana":
            facts_data = {
                "common_name": "Green Iguana",
                "scientific_display_name": "Iguana iguana",
                "size_summary": "4–6 ft (1.2–1.8 m) including long tail",
                "weight_summary": "8–17 lbs (3.6–7.7 kg)",
                "blurb": (
                    "A large arboreal lizard native to Central and South America that has established breeding populations along Southwest Florida canals and seawalls. "
                    "Adults bask in warm sunshine and dive into water when startled."
                ),
                "safety_note": (
                    "Not venomous, but can deliver painful tail whips, sharp claw scratches, and strong bites if cornered. Observe from a safe distance."
                ),
                "is_venomous_or_hazardous": False,
                "native_status": "invasive",
                "regional_habitat": (
                    "Common along residential canals, seawalls, mangrove edges, and park trees across Lee, Collier, and Charlotte counties."
                ),
                "regulation_note": (
                    "Listed as a Prohibited nonnative species in Florida by FWC; cannot be possessed as pets or relocated alive off private property."
                ),
            }
        elif slug == "caracara-plancus":
            facts_data = {
                "common_name": "Crested Caracara",
                "scientific_display_name": "Caracara plancus",
                "size_summary": "19–23 in (48–58 cm) length; 47–52 in wingspan",
                "weight_summary": "1.8–2.9 lbs (0.8–1.3 kg)",
                "blurb": (
                    "A bold, long-legged falcon relative often seen walking across open ranchlands and prairies in search of prey and carrion. "
                    "Its dark crest, crisp white neck, and bright orange-red facial skin make it unmistakable in the field."
                ),
                "safety_note": (
                    "Generally harmless to humans; maintain respectful observation distance to avoid disturbing nesting territories."
                ),
                "is_venomous_or_hazardous": False,
                "native_status": "native",
                "regional_habitat": (
                    "Inhabits open dry prairies, cattle pastures, and cabbage palm hammocks in interior Southwest Florida counties."
                ),
                "regulation_note": (
                    "Federally and state-listed as Threatened in Florida under the Endangered Species Act and FWC rules; disturbing nests is strictly prohibited."
                ),
            }
        else:
            facts_data = {
                "common_name": common_name,
                "scientific_display_name": format_scientific_display_name(sci_display),
                "size_summary": "20–36 in (51–91 cm) typical adult length",
                "weight_summary": "4–15 lbs (1.8–6.8 kg) average adult weight",
                "blurb": (
                    f"{common_name} ({format_scientific_display_name(sci_display)}) is an iconic species of Southwest Florida's coastal and estuarine ecosystems. "
                    "Frequently encountered along mangrove shorelines, grass flats, passes, and backwater creeks throughout the region."
                ),
                "safety_note": (
                    "Handle with wet hands and watch for sharp gill plates or fin spines when releasing; observe wild animals safely without crowding."
                    if not is_hazardous
                    else "Potentially hazardous wildlife. Maintain a wide safety buffer and never attempt to handle or feed."
                ),
                "is_venomous_or_hazardous": is_hazardous,
                "native_status": native_status if native_status in ("native", "invasive", "migratory") else "native",
                "regional_habitat": (
                    "Found throughout Southwest Florida estuaries, Pine Island Sound, Charlotte Harbor, Sanibel shorelines, and Ten Thousand Islands mangroves."
                ),
                "regulation_note": (
                    "Managed by the Florida Fish and Wildlife Conservation Commission (FWC). Verify current seasonal closures, slot limits, and protected status before harvest."
                ),
            }

        citations = [
            {
                "title": f"FWC Wildlife Profile: {facts_data['common_name']}",
                "url": f"https://myfwc.com/wildlifehabitats/profiles/{slug}/",
            },
            {
                "title": f"UF/IFAS Field Guide: {facts_data['scientific_display_name']}",
                "url": f"https://edis.ifas.ufl.edu/topics/{slug}",
            },
        ]

        if schema_cls is CombinedSpeciesFacts:
            model = CombinedSpeciesFacts(
                **facts_data,
                citations=[Citation(**c) for c in citations],
            )
        elif schema_cls is GlobalSpeciesFacts:
            model = GlobalSpeciesFacts(
                common_name=facts_data["common_name"],
                scientific_display_name=facts_data["scientific_display_name"],
                size_summary=facts_data["size_summary"],
                weight_summary=facts_data["weight_summary"],
                blurb=facts_data["blurb"],
                safety_note=facts_data["safety_note"],
                is_venomous_or_hazardous=facts_data["is_venomous_or_hazardous"],
                citations=[Citation(**c) for c in citations],
            )
        else:
            model = RegionalSpeciesFacts(
                native_status=facts_data["native_status"],
                regional_habitat=facts_data["regional_habitat"],
                regulation_note=facts_data["regulation_note"],
            )
        return model, citations


def create_dynamodb_tables(ddb: Any) -> None:
    """Create all 5 DynamoDB tables matching infra/main/dynamodb.tf."""
    ddb.create_table(
        TableName=TABLE_NAMES["regions"],
        KeySchema=[{"AttributeName": "region_id", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "region_id", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName=TABLE_NAMES["species"],
        KeySchema=[{"AttributeName": "scientific_name", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "scientific_name", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName=TABLE_NAMES["region_species"],
        KeySchema=[
            {"AttributeName": "region_id", "KeyType": "HASH"},
            {"AttributeName": "scientific_name", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "region_id", "AttributeType": "S"},
            {"AttributeName": "scientific_name", "AttributeType": "S"},
            {"AttributeName": "dex_number", "AttributeType": "N"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "by-dex-number",
                "KeySchema": [
                    {"AttributeName": "region_id", "KeyType": "HASH"},
                    {"AttributeName": "dex_number", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName=TABLE_NAMES["user_unlocks"],
        KeySchema=[
            {"AttributeName": "user_region_key", "KeyType": "HASH"},
            {"AttributeName": "scientific_name", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "user_region_key", "AttributeType": "S"},
            {"AttributeName": "scientific_name", "AttributeType": "S"},
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    ddb.create_table(
        TableName=TABLE_NAMES["user_sightings"],
        KeySchema=[
            {"AttributeName": "user_id", "KeyType": "HASH"},
            {"AttributeName": "sighting_id", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "user_id", "AttributeType": "S"},
            {"AttributeName": "sighting_id", "AttributeType": "S"},
            {"AttributeName": "user_region_key", "AttributeType": "S"},
            {"AttributeName": "user_species_key", "AttributeType": "S"},
            {"AttributeName": "observed_at", "AttributeType": "S"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "by-user-region",
                "KeySchema": [
                    {"AttributeName": "user_region_key", "KeyType": "HASH"},
                    {"AttributeName": "observed_at", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            },
            {
                "IndexName": "by-user-species",
                "KeySchema": [
                    {"AttributeName": "user_species_key", "KeyType": "HASH"},
                    {"AttributeName": "observed_at", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            },
        ],
        BillingMode="PAY_PER_REQUEST",
    )


class LocalRuntime:
    def __init__(self, host: str, port: int, use_live_gemini: bool = False) -> None:
        self.base_url = f"http://{host}:{port}"
        self.mock = mock_aws()
        self.mock.start()

        self.ddb = boto3.resource("dynamodb", region_name=AWS_REGION)
        create_dynamodb_tables(self.ddb)

        catalog_path = REPO_ROOT / "data" / "regions" / "swfl.json"
        catalog = validate_catalog(load_json(catalog_path))
        self.seed_summary = seed_catalog_to_dynamodb(
            catalog,
            regions_table_name=TABLE_NAMES["regions"],
            region_species_table_name=TABLE_NAMES["region_species"],
            dynamodb_resource=self.ddb,
        )

        self.s3 = LocalS3Client(self.base_url)
        self.auth = LocalAuthStore()
        gemini_model = os.getenv("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL
        self.settings = Settings(
            environment="local",
            aws_region=AWS_REGION,
            gemini_api_key_ssm_param="/wildlife-dex-local/gemini-api-key",
            regions_table=TABLE_NAMES["regions"],
            species_table=TABLE_NAMES["species"],
            region_species_table=TABLE_NAMES["region_species"],
            user_unlocks_table=TABLE_NAMES["user_unlocks"],
            user_sightings_table=TABLE_NAMES["user_sightings"],
            photos_bucket=BUCKET_NAME,
            gemini_model=gemini_model,
        )

        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        if use_live_gemini and gemini_key:
            self.gemini: Any = GeminiWildlifeClient(api_key=gemini_key, model=gemini_model)
            self.gemini_mode = "live"
        else:
            self.gemini = LocalGeminiWildlifeClient(catalog["species"])
            self.gemini_mode = "simulated"


def make_handler(runtime: LocalRuntime) -> type[BaseHTTPRequestHandler]:
    class LocalAPIHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            sys.stderr.write(f"[local-api] {self.address_string()} - {format % args}\n")

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "authorization, content-type")
            self.send_header("Access-Control-Max-Age", "3600")

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            encoded = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def _send_lambda_response(self, resp: dict[str, Any]) -> None:
            status = int(resp.get("statusCode", 200))
            body_str = resp.get("body") or ""
            encoded = body_str.encode("utf-8") if isinstance(body_str, str) else bytes(body_str)
            self.send_response(status)
            self._send_cors_headers()
            for k, v in (resp.get("headers") or {}).items():
                if k.lower() != "content-length":
                    self.send_header(k, str(v))
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def _read_body(self) -> bytes:
            length = int(self.headers.get("Content-Length") or "0")
            return self.rfile.read(length) if length > 0 else b""

        def _build_api_gw_event(
            self,
            method: str,
            path: str,
            path_params: dict[str, str],
            body_bytes: bytes,
            claims: dict[str, Any] | None,
        ) -> dict[str, Any]:
            event: dict[str, Any] = {
                "version": "2.0",
                "rawPath": path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "pathParameters": path_params,
                "requestContext": {
                    "http": {
                        "method": method,
                        "path": path,
                    }
                },
                "body": body_bytes.decode("utf-8") if body_bytes else "",
                "isBase64Encoded": False,
            }
            if claims is not None:
                event["requestContext"]["authorizer"] = {"jwt": {"claims": claims}}
            return event

        def _extract_claims_or_401(self) -> dict[str, Any] | None:
            auth_header = self.headers.get("Authorization") or ""
            if not auth_header.startswith("Bearer "):
                self._send_json(401, {"error": {"code": "UNAUTHORIZED", "message": "Missing Bearer token."}})
                return None
            claims = verify_jwt(auth_header[7:].strip())
            if claims is None:
                self._send_json(401, {"error": {"code": "UNAUTHORIZED", "message": "Invalid or expired token."}})
                return None
            return claims

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors_headers()
            self.end_headers()

        def do_GET(self) -> None:
            self._dispatch("GET")

        def do_POST(self) -> None:
            self._dispatch("POST")

        def do_PUT(self) -> None:
            self._dispatch("PUT")

        def do_PATCH(self) -> None:
            self._dispatch("PATCH")

        def do_DELETE(self) -> None:
            self._dispatch("DELETE")

        def _dispatch(self, method: str) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query)

            # 1. Local S3 presigned PUT/GET handler
            if path.startswith("/__s3/"):
                remainder = unquote(path[len("/__s3/"):])
                parts = remainder.split("/", 1)
                if len(parts) != 2:
                    self._send_json(400, {"error": "Invalid S3 path"})
                    return
                bucket, key = parts
                op = (query.get("op") or [""])[0]
                exp = (query.get("exp") or [""])[0]
                sig = (query.get("sig") or [""])[0]
                expected_op = "put" if method == "PUT" else "get"
                if op != expected_op or not runtime.s3.verify_presigned(op, bucket, key, exp, sig):
                    self._send_json(403, {"error": "Invalid or expired presigned URL"})
                    return

                if method == "PUT":
                    raw = self._read_body()
                    ct = self.headers.get("Content-Type") or "application/octet-stream"
                    runtime.s3.put_object(Bucket=bucket, Key=key, Body=raw, ContentType=ct)
                    self.send_response(200)
                    self._send_cors_headers()
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                if method == "GET":
                    try:
                        obj = runtime.s3.get_object(Bucket=bucket, Key=key)
                        data = obj["Body"].read()
                        ct = obj["ContentType"]
                        self.send_response(200)
                        self._send_cors_headers()
                        self.send_header("Content-Type", ct)
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    except ClientError:
                        self._send_json(404, {"error": "Not found"})
                    return

                self._send_json(405, {"error": "Method not allowed"})
                return

            # 2. Local health / dev control / auth routes
            if method == "GET" and path == "/__local/health":
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "gemini_mode": runtime.gemini_mode,
                        "seeded_region": runtime.seed_summary,
                    },
                )
                return

            if method == "GET" and path == "/__local/stats":
                ai_stats = runtime.gemini.stats() if hasattr(runtime.gemini, "stats") else {"mode": "live"}
                self._send_json(
                    200,
                    {
                        "ai": ai_stats,
                        "s3_keys": runtime.s3.list_keys(),
                    },
                )
                return

            if method == "POST" and path == "/__local/ai-scenario":
                body = json.loads(self._read_body() or b"{}")
                scenario = str(body.get("scenario") or "snook")
                if hasattr(runtime.gemini, "set_scenario"):
                    runtime.gemini.set_scenario(scenario)
                self._send_json(200, {"scenario": scenario})
                return

            if method == "POST" and path == "/__local/auth/signin":
                body = json.loads(self._read_body() or b"{}")
                status, res = runtime.auth.sign_in(str(body.get("email") or ""), str(body.get("password") or ""))
                self._send_json(status, res)
                return

            if method == "POST" and path == "/__local/auth/complete-new-password":
                body = json.loads(self._read_body() or b"{}")
                status, res = runtime.auth.complete_new_password(
                    str(body.get("challenge") or ""),
                    str(body.get("newPassword") or ""),
                )
                self._send_json(status, res)
                return

            if method == "POST" and path == "/__local/auth/forgot-password":
                body = json.loads(self._read_body() or b"{}")
                status, res = runtime.auth.forgot_password(str(body.get("email") or ""))
                self._send_json(status, res)
                return

            if method == "POST" and path == "/__local/auth/confirm-forgot-password":
                body = json.loads(self._read_body() or b"{}")
                status, res = runtime.auth.confirm_forgot_password(
                    str(body.get("email") or ""),
                    str(body.get("code") or ""),
                    str(body.get("newPassword") or ""),
                )
                self._send_json(status, res)
                return

            # 3. Authenticated API Gateway routes -> Real Lambda Handlers
            claims = self._extract_claims_or_401()
            if claims is None:
                return

            body_bytes = self._read_body()

            # GET /me
            if method == "GET" and path == "/me":
                ev = self._build_api_gw_event(method, path, {}, body_bytes, claims)
                self._send_lambda_response(me_handler.handler(ev))
                return

            # GET /regions
            if method == "GET" and path == "/regions":
                ev = self._build_api_gw_event(method, path, {}, body_bytes, claims)
                self._send_lambda_response(
                    regions_handler.handler(ev, dynamodb_resource=runtime.ddb, settings=runtime.settings)
                )
                return

            # POST /uploads/presign
            if method == "POST" and path == "/uploads/presign":
                ev = self._build_api_gw_event(method, path, {}, body_bytes, claims)
                self._send_lambda_response(
                    uploads_handler.handler(ev, s3_client=runtime.s3, settings=runtime.settings)
                )
                return

            # GET /regions/{region_id}/dex
            m = re.fullmatch(r"/regions/([^/]+)/dex", path)
            if method == "GET" and m:
                ev = self._build_api_gw_event(
                    method, path, {"region_id": unquote(m.group(1))}, body_bytes, claims
                )
                self._send_lambda_response(
                    dex_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        settings=runtime.settings,
                    )
                )
                return

            # POST /regions/{region_id}/identify
            m = re.fullmatch(r"/regions/([^/]+)/identify", path)
            if method == "POST" and m:
                ev = self._build_api_gw_event(
                    method, path, {"region_id": unquote(m.group(1))}, body_bytes, claims
                )
                self._send_lambda_response(
                    identify_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        gemini_client=runtime.gemini,
                        settings=runtime.settings,
                    )
                )
                return

            # POST /regions/{region_id}/sightings
            m = re.fullmatch(r"/regions/([^/]+)/sightings", path)
            if method == "POST" and m:
                ev = self._build_api_gw_event(
                    method, path, {"region_id": unquote(m.group(1))}, body_bytes, claims
                )
                self._send_lambda_response(
                    sightings_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        gemini_client=runtime.gemini,
                        settings=runtime.settings,
                    )
                )
                return

            # GET /regions/{region_id}/sightings/map
            m = re.fullmatch(r"/regions/([^/]+)/sightings/map", path)
            if method == "GET" and m:
                ev = self._build_api_gw_event(
                    method, path, {"region_id": unquote(m.group(1))}, body_bytes, claims
                )
                self._send_lambda_response(
                    sightings_map_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        settings=runtime.settings,
                    )
                )
                return

            # GET /regions/{region_id}/species/{scientific_name}
            m = re.fullmatch(r"/regions/([^/]+)/species/([^/]+)", path)
            if method == "GET" and m:
                ev = self._build_api_gw_event(
                    method,
                    path,
                    {
                        "region_id": unquote(m.group(1)),
                        "scientific_name": unquote(m.group(2)),
                    },
                    body_bytes,
                    claims,
                )
                self._send_lambda_response(
                    species_detail_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        settings=runtime.settings,
                    )
                )
                return

            # PUT /regions/{region_id}/unlocks/{scientific_name}/trophy
            m = re.fullmatch(r"/regions/([^/]+)/unlocks/([^/]+)/trophy", path)
            if method == "PUT" and m:
                ev = self._build_api_gw_event(
                    method,
                    path,
                    {
                        "region_id": unquote(m.group(1)),
                        "scientific_name": unquote(m.group(2)),
                    },
                    body_bytes,
                    claims,
                )
                self._send_lambda_response(
                    species_detail_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        settings=runtime.settings,
                    )
                )
                return

            # PATCH / DELETE /sightings/{sighting_id}
            m = re.fullmatch(r"/sightings/([^/]+)", path)
            if method in ("PATCH", "DELETE") and m:
                ev = self._build_api_gw_event(
                    method,
                    path,
                    {"sighting_id": unquote(m.group(1))},
                    body_bytes,
                    claims,
                )
                self._send_lambda_response(
                    sightings_handler.handler(
                        ev,
                        dynamodb_resource=runtime.ddb,
                        s3_client=runtime.s3,
                        settings=runtime.settings,
                    )
                )
                return

            self._send_json(404, {"error": {"code": "NOT_FOUND", "message": f"No route for {method} {path}"}})

    return LocalAPIHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Wildlife Dex local backend server.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--live-gemini", action="store_true", help="Use real Gemini API if GEMINI_API_KEY is set.")
    args = parser.parse_args()

    runtime = LocalRuntime(host=args.host, port=args.port, use_live_gemini=args.live_gemini)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(runtime))

    print(
        f"Wildlife Dex local API running at http://{args.host}:{args.port} "
        f"(seeded {runtime.seed_summary['species_upserted']} species in '{runtime.seed_summary['region_id']}', "
        f"AI mode: {runtime.gemini_mode})",
        flush=True,
    )
    print("Local dev test accounts:", flush=True)
    print("  - field@example.com / FieldPass123 (ready)", flush=True)
    print("  - invited@example.com / TempPass123 (first-login NEW_PASSWORD_REQUIRED)", flush=True)
    print("  - angler2@example.com / AnglerPass123 (second user for isolation)", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        runtime.mock.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
