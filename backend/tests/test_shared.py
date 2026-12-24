"""Unit tests for shared auth, response, and config utilities."""

from __future__ import annotations

import json
from decimal import Decimal

import pytest

from shared.auth import AuthenticatedUser, AuthenticationError, extract_user
from shared.config import DEFAULT_GEMINI_MODEL, Settings
from shared.responses import error_response, json_response


def test_extract_user_returns_verified_claims() -> None:
    event = {
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": "user-123-abc",
                        "email": "dad@example.com",
                    }
                }
            }
        }
    }
    user = extract_user(event)
    assert user == AuthenticatedUser(user_id="user-123-abc", email="dad@example.com")


def test_extract_user_falls_back_to_cognito_username_when_email_absent() -> None:
    event = {
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": "user-456",
                        "cognito:username": "angler@example.com",
                    }
                }
            }
        }
    }
    user = extract_user(event)
    assert user.user_id == "user-456"
    assert user.email == "angler@example.com"


@pytest.mark.parametrize(
    "bad_event",
    [
        {},
        {"requestContext": {}},
        {"requestContext": {"authorizer": {}}},
        {"requestContext": {"authorizer": {"jwt": {}}}},
        {"requestContext": {"authorizer": {"jwt": {"claims": {}}}}},
        {"requestContext": {"authorizer": {"jwt": {"claims": {"sub": "   "}}}}},
    ],
)
def test_extract_user_rejects_missing_claims(bad_event: dict) -> None:
    with pytest.raises(AuthenticationError):
        extract_user(bad_event)


def test_json_response_encodes_decimals_and_sets_headers() -> None:
    resp = json_response(200, {"count": Decimal("3"), "weight": Decimal("12.5")})
    assert resp["statusCode"] == 200
    assert resp["headers"]["Content-Type"] == "application/json; charset=utf-8"
    assert resp["headers"]["Cache-Control"] == "no-store"
    assert json.loads(resp["body"]) == {"count": 3, "weight": 12.5}


def test_error_response_structure() -> None:
    resp = error_response(401, "UNAUTHORIZED", "Missing token")
    assert resp["statusCode"] == 401
    assert json.loads(resp["body"]) == {
        "error": {"code": "UNAUTHORIZED", "message": "Missing token"}
    }


def test_settings_from_env_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY_SSM_PARAM", raising=False)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    settings = Settings.from_env()
    assert settings.aws_region == "us-east-1"
    assert settings.gemini_api_key_ssm_param == "/schoolhouse-rock-prod/gemini-api-key"
    assert settings.gemini_model == DEFAULT_GEMINI_MODEL == "gemini-3.8-flash"


def test_settings_from_env_gemini_model_override_and_blank_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "  gemini-3.5-flash-lite  ")
    assert Settings.from_env().gemini_model == "gemini-3.5-flash-lite"

    monkeypatch.setenv("GEMINI_MODEL", "   ")
    assert Settings.from_env().gemini_model == DEFAULT_GEMINI_MODEL
