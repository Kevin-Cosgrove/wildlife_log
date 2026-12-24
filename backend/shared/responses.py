"""Standardized JSON response helpers for API Gateway HTTP API v2 Lambdas."""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, Mapping


class _DynamoJSONEncoder(json.JSONEncoder):
    """JSON encoder that safely serializes DynamoDB Decimal values."""

    def default(self, o: Any) -> Any:
        if isinstance(o, Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def json_response(
    status_code: int,
    body: Any,
    headers: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Build an API Gateway HTTP API v2 JSON response."""
    merged_headers: dict[str, str] = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
    }
    if headers:
        merged_headers.update(headers)

    return {
        "statusCode": status_code,
        "headers": merged_headers,
        "body": json.dumps(body, cls=_DynamoJSONEncoder),
    }


def error_response(
    status_code: int,
    code: str,
    message: str,
    details: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a structured JSON error payload."""
    error_payload: dict[str, Any] = {
        "code": code,
        "message": message,
    }
    if details:
        error_payload["details"] = dict(details)
    return json_response(status_code, {"error": error_payload})
