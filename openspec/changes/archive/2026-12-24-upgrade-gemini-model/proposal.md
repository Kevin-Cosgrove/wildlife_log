# Proposal

## Why

Wildlife Dex currently hardcodes `gemini-2.5-flash` in the backend Gemini client (`backend/services/gemini_client.py`). That model is deprecated on the Gemini Developer API and no longer supported for reliable production operation, leaving wildlife photo identification, manual species validation, and grounded species enrichment broken or vulnerable to breaking behavior. Upgrading to `gemini-3.8-flash` and making the model configurable via runtime environment and infrastructure variables restores reliable AI operation and makes future model upgrades a configuration change rather than a code edit.

## What Changes

- Upgrade the default Gemini model from `gemini-2.5-flash` to `gemini-3.8-flash` across backend wildlife identification, manual species validation, and web-grounded species enrichment.
- Add a configurable `GEMINI_MODEL` runtime environment setting (defaulting to `gemini-3.8-flash`) wired through `backend/shared/config.py`, `backend/services/gemini_client.py`, `scripts/local_server.py`, Terraform (`infra/main/variables.tf`, `infra/main/api.tf`, `infra/main/terraform.tfvars.example`), and GitHub Actions workflows (`.github/workflows/ci.yml`, `.github/workflows/deploy.yml`).
- Update `GeminiWildlifeClient` request configuration for Gemini 3.x compatibility:
  - Replace deprecated `temperature` overrides with `types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW)` to keep latency and thinking-token usage bounded within the 30-second API Gateway / Lambda timeout (avoiding unsupported `MINIMAL`).
  - Pass `response_mime_type="application/json"` and `response_schema` alongside `GoogleSearch()` in `generate_grounded_json()` while retaining the single JSON-repair fallback retry for resilience.
- Update backend unit tests and Terraform tests/docs to cover the new default model, `GEMINI_MODEL` configuration wiring, and Gemini 3.x request configuration.

## Capabilities

### New Capabilities

### Modified Capabilities
- `aws-infrastructure`: Add configurable `gemini_model` infrastructure variable (default `gemini-3.8-flash`) wired into the AI-enabled Lambda functions (`identify` and `sightings`) as `GEMINI_MODEL` and forwarded from optional CI/CD repository variables.

## Impact

- **Backend**: `backend/shared/config.py`, `backend/services/gemini_client.py`, `backend/tests/test_gemini_client.py`, `backend/tests/test_shared.py`, `scripts/local_server.py`.
- **Infrastructure & CI/CD**: `infra/main/variables.tf`, `infra/main/api.tf`, `infra/main/terraform.tfvars.example`, `infra/README.md`, `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`.
- **Dependencies**: No new Python packages required (`google-genai==3.12.0` is already locked in `backend/uv.lock` and supports `ThinkingConfig` / `ThinkingLevel`).
- **APIs & Frontend**: No HTTP API contract or frontend changes.
