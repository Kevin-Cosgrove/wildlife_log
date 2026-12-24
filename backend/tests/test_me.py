"""Unit tests for GET /me Lambda handler."""

from __future__ import annotations

import json

from handlers.me import handler


def test_me_handler_returns_200_with_verified_identity() -> None:
    event = {
        "queryStringParameters": {"user_id": "spoofed-attacker-id"},
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": "real-cognito-sub",
                        "email": "dad@example.com",
                    }
                }
            }
        },
    }
    resp = handler(event, None)
    assert resp["statusCode"] == 200
    assert json.loads(resp["body"]) == {
        "user_id": "real-cognito-sub",
        "email": "dad@example.com",
    }


def test_me_handler_returns_401_without_jwt_claims() -> None:
    resp = handler({"requestContext": {}}, None)
    assert resp["statusCode"] == 401
    payload = json.loads(resp["body"])
    assert payload["error"]["code"] == "UNAUTHORIZED"
