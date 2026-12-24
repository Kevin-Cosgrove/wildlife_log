"""GET /me session verification Lambda handler."""

from __future__ import annotations

from typing import Any, Mapping

from shared.auth import AuthenticationError, extract_user
from shared.responses import error_response, json_response


def handler(event: Mapping[str, Any], _context: Any = None) -> dict[str, Any]:
    """Return the authenticated user's verified identity extracted from Cognito JWT claims."""
    try:
        user = extract_user(event)
    except AuthenticationError:
        return error_response(401, "UNAUTHORIZED", "Authentication required.")

    return json_response(
        200,
        {
            "user_id": user.user_id,
            "email": user.email,
        },
    )
