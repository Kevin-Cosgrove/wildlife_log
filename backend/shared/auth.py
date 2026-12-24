"""JWT claim extraction for Cognito-authenticated API Gateway HTTP API requests."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping


class AuthenticationError(Exception):
    """Raised when verified Cognito JWT claims are missing or invalid."""


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    """Verified user identity extracted exclusively from JWT authorizer claims."""

    user_id: str
    email: str | None = None


def extract_user(event: Mapping[str, Any]) -> AuthenticatedUser:
    """Extract the acting user strictly from API Gateway HTTP API JWT authorizer claims.

    Client-supplied query strings, headers, or body fields are never trusted for identity.
    """
    request_context = event.get("requestContext")
    if not isinstance(request_context, Mapping):
        raise AuthenticationError("Missing requestContext in event.")

    authorizer = request_context.get("authorizer")
    if not isinstance(authorizer, Mapping):
        raise AuthenticationError("Missing authorizer context in event.")

    jwt_block = authorizer.get("jwt")
    if not isinstance(jwt_block, Mapping):
        raise AuthenticationError("Missing JWT authorizer claims in event.")

    claims = jwt_block.get("claims")
    if not isinstance(claims, Mapping):
        raise AuthenticationError("Missing claims dictionary in JWT authorizer.")

    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        raise AuthenticationError("Missing required 'sub' claim in JWT.")

    raw_email = claims.get("email") or claims.get("cognito:username")
    email = raw_email.strip() if isinstance(raw_email, str) and raw_email.strip() else None

    return AuthenticatedUser(user_id=sub.strip(), email=email)
