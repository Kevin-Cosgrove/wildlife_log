# Design

## Context

See [proposal.md](./proposal.md) for motivation and scope.

Wildlife Dex invokes the Gemini Developer API from a single backend wrapper ([gemini_client.py](../../../backend/services/gemini_client.py)) using `google-genai==3.12.0` (already locked in `backend/uv.lock`). Two Lambda functions use this client:
- `wildlife-dex-<env>-identify` (`handlers/identify.py`): calls `identify_wildlife_image()` with image bytes + structured JSON schema.
- `wildlife-dex-<env>-sightings` (`handlers/sightings.py`): calls `validate_manual_species()` (text + structured JSON schema) and `generate_grounded_json()` (Google Search tool + Pydantic validation with a single JSON-repair fallback retry).

Both Lambda functions have a 30-second timeout, matching API Gateway HTTP API's 30-second integration limit. Today, `DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"` is hardcoded in `gemini_client.py`, `Settings` in `backend/shared/config.py` has no `gemini_model` field, and Terraform does not pass `GEMINI_MODEL` to the Lambdas.

## Goals / Non-Goals

**Goals:**
- Upgrade the default model to `gemini-3.8-flash` across all Gemini calls (vision identification, manual validation, and grounded species enrichment).
- Make the Gemini model configurable via `GEMINI_MODEL` across backend settings, local dev server, Terraform, and GitHub Actions so future model transitions require only a configuration change.
- Align `GenerateContentConfig` with Gemini 3.x API behavior so requests stay fast, predictable, and well within the 30-second API Gateway / Lambda timeout.

**Non-Goals:**
- Splitting vision identification and enrichment onto separate model variables (can be added later if needed; a single `GEMINI_MODEL` keeps configuration simple).
- Changing DynamoDB schemas, API HTTP contracts, frontend UI, or IAM policies.
- Upgrading `google-genai` (version `3.12.0` already supports `types.ThinkingConfig` and `types.ThinkingLevel`).

## Decisions

### 1. Default Model: `gemini-3.8-flash`
- **Decision**: Set `DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"` in `backend/services/gemini_client.py` and default `var.gemini_model = "gemini-3.8-flash"` in `infra/main/variables.tf`.
- **Rationale**: `gemini-3.8-flash` is an active Gemini 3.x Flash release with multimodal image support, Google Search grounding, and structured JSON output. For a family-scale field-dex, its stronger visual reasoning improves lookalike disambiguation (e.g., water snake vs. cottonmouth, juvenile shorebirds) at negligible monthly cost.
- **Alternatives considered**:
  - `gemini-3.5-flash-lite` — lower per-token cost and official auto-route target for `gemini-2.5-flash`, but weaker on difficult visual lookalikes; operators can still switch to it at any time via `GEMINI_MODEL`.
  - Split models (`gemini-3.8-flash` for vision + `gemini-3.5-flash-lite` for text/enrichment) — rejected to avoid extra configuration surface area when single-model costs are already minimal.

### 2. Configurable `GEMINI_MODEL` End-to-End
- **Decision**:
  - Add `gemini_model: str = DEFAULT_GEMINI_MODEL` to `Settings` in `backend/shared/config.py`, populated from `os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)` (falling back to the default if unset or blank).
  - Have `GeminiWildlifeClient.from_settings(settings, ...)` default `model` to `settings.gemini_model` when not explicitly passed.
  - Update `scripts/local_server.py` to pass `GEMINI_MODEL` (when set in the environment) into `Settings` / `GeminiWildlifeClient`.
  - Add `variable "gemini_model"` (default `"gemini-3.8-flash"`, validated non-empty) in `infra/main/variables.tf`, pass `GEMINI_MODEL = var.gemini_model` to `aws_lambda_function.identify` and `aws_lambda_function.sightings` in `infra/main/api.tf`, document it in `infra/main/terraform.tfvars.example` and `infra/README.md`, and forward optional `vars.GEMINI_MODEL` in `.github/workflows/ci.yml` and `.github/workflows/deploy.yml`.
- **Rationale**: Prevents future Gemini deprecations from requiring code edits and ensures PR Terraform plans match production deployments.
- **Alternatives considered**:
  - Hardcoding the new model string only in Python — rejected because model lifecycles move fast and an env/Terraform variable is minimal and aligns with `gemini_api_key_ssm_parameter_name`.

### 3. Gemini 3.x Request Configuration (`ThinkingLevel.LOW`, Drop `temperature`, Grounded Structured Output)
- **Decision**:
  - Remove legacy `temperature` arguments from `types.GenerateContentConfig` across `identify_wildlife_image()`, `validate_manual_species()`, and `generate_grounded_json()` (both primary and repair calls).
  - Set `thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW)` on all `GenerateContentConfig` calls.
  - In `generate_grounded_json()`, pass `response_mime_type="application/json"` and `response_schema=schema_cls` alongside `tools=[google_search_tool]` on the primary call, while preserving the single JSON-repair fallback retry if parsing/validation fails.
- **Rationale**:
  - On `gemini-3.8-flash`, `temperature` is silently ignored and Google recommends omitting it.
  - `gemini-3.8-flash` rejects `thinking_level="MINIMAL"` with `400 INVALID_ARGUMENT` (supported values are `LOW`, `MEDIUM`, `HIGH`). Using `ThinkingLevel.LOW` bounds latency and thinking-token spend while avoiding the default `MEDIUM` thinking overhead against the 30-second API Gateway timeout.
  - Gemini 3+ natively supports combining `GoogleSearch()` with structured JSON schemas, eliminating most repair round-trips (improving p95 enrichment latency) while keeping the repair retry as defense-in-depth.
- **Alternatives considered**:
  - `ThinkingLevel.MINIMAL` — rejected because `gemini-3.8-flash` returns HTTP 400 for `MINIMAL`.
  - Leaving default `MEDIUM` thinking — higher risk of approaching the 30-second API Gateway timeout during grounded search + image analysis.
  - Removing the JSON-repair retry completely — rejected because keeping it costs nothing on the happy path and protects against occasional schema/grounding formatting quirks.

## Risks / Trade-offs

- **Thinking level compatibility if `GEMINI_MODEL` is overridden to a model with different `thinking_level` rules** → `LOW` is broadly supported across Gemini 3.x Flash models (`gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.8-flash`). Document supported Gemini 3.x Flash models in `infra/README.md`.
- **Grounded search + `response_schema` edge cases** → Retaining the existing `_parse_structured` / `_extract_json_text` handling plus single repair fallback in `generate_grounded_json()` ensures transient schema deviations still succeed cleanly without writing partial DynamoDB records.
- **Unit test mocks vs. live API validation** → Unit tests mock `genai.Client`, so they verify request payload construction (`model`, `thinking_config`, `response_schema`, absence of `temperature`) rather than live API acceptance. Verify once against the live Gemini API via `scripts/local_server.py --live-gemini` or after deploying to `prod`.

## Migration Plan

1. Implement backend, Terraform, CI/CD, and unit test updates.
2. Run `uv run pytest` in `backend/`, plus `terraform fmt -recursive -check infra/`, `terraform validate`, and `terraform test` in `infra/main`.
3. Deploy via GitHub Actions (`Deploy Prod`) or `./scripts/deploy.sh prod`. No database migrations, IAM updates, or bootstrap changes are required.
4. Smoke-test photo identification, manual species validation, and cache-miss species enrichment on the deployed app.
5. **Rollback**: Set GitHub repository variable `GEMINI_MODEL` (or Terraform `gemini_model`) to an alternative supported model (e.g., `gemini-3.5-flash-lite`) and re-deploy—no code rollback required.
