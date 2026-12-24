# Tasks

## 1. Backend Configuration and Gemini 3.x Client Upgrade

- [x] 1.1 Update `backend/shared/config.py` to add `gemini_model: str` (defaulting to `"gemini-3.8-flash"` via `GEMINI_MODEL` env var, falling back when blank) and add/update unit tests in `backend/tests/test_shared.py`; verify with `cd backend && uv run pytest tests/test_shared.py`.
- [x] 1.2 Update `backend/services/gemini_client.py` to set `DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"`, pass `settings.gemini_model` in `GeminiWildlifeClient.from_settings()`, replace deprecated `temperature` arguments with `types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW)`, and pass `response_mime_type="application/json"` + `response_schema=schema_cls` alongside `GoogleSearch()` in `generate_grounded_json()` while preserving the single JSON-repair fallback retry; add unit tests in `backend/tests/test_gemini_client.py` covering default model, `from_settings()` model override, `ThinkingLevel.LOW` config without `temperature`, and grounded structured output + repair fallback, and verify with `cd backend && uv run pytest tests/test_gemini_client.py tests/test_enrichment.py tests/test_identify.py tests/test_sightings.py`.
- [x] 1.3 Update `scripts/local_server.py` so `--live-gemini` passes `GEMINI_MODEL` (when set in the environment) into `Settings` and `GeminiWildlifeClient`; verify with `python3 -m py_compile scripts/local_server.py`.

## 2. Infrastructure, CI/CD, and Documentation

- [x] 2.1 Add `variable "gemini_model"` (default `"gemini-3.8-flash"`, non-empty validation) to `infra/main/variables.tf`, pass `GEMINI_MODEL = var.gemini_model` to `aws_lambda_function.identify` and `aws_lambda_function.sightings` in `infra/main/api.tf`, update `infra/main/terraform.tfvars.example` and `infra/README.md`, and add Terraform plan tests asserting the default and custom `gemini_model` Lambda env vars; verify with `terraform fmt -recursive -check infra/`, `terraform -chdir=infra/main validate`, and `terraform -chdir=infra/main test`.
- [x] 2.2 Update `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` to forward optional `vars.GEMINI_MODEL` as `-var="gemini_model=${GEMINI_MODEL}"` when non-empty; verify YAML syntax and workflow variable wiring match `GEMINI_API_KEY_SSM_PARAMETER_NAME`.

## 3. Full Verification

- [x] 3.1 Run the full backend test suite (`cd backend && uv run pytest`) and Terraform checks (`terraform fmt -recursive -check infra/`, `terraform -chdir=infra/main validate`, `terraform -chdir=infra/main test`, `terraform -chdir=infra/bootstrap test`) and confirm all checks pass.
