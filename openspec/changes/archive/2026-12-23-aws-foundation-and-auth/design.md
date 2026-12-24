# Design

## Context

See `proposal.md` for motivation and scope, and `specs/{aws-infrastructure,user-auth,pwa-app-shell}/spec.md` for behavioral requirements.

This is a greenfield repository (`wildlife_log`) targeting a standalone AWS deployment in `us-east-1` whose application resources are isolated from any existing AWS applications in the account, while referencing the existing Gemini API key stored in SSM Parameter Store (`/schoolhouse-rock-prod/gemini-api-key`) strictly in read-only mode. All subsequent feature changes (`regional-pokedex-catalog`, `ai-identification-and-sightings`, `private-sightings-map`) build directly on the Terraform foundation, DynamoDB table schemas, Cognito JWT identity model, and React PWA shell established here.

## Goals / Non-Goals

**Goals:**
- Establish clean repository layout (`infra/`, `backend/`, `frontend/`, `data/`, `scripts/`) and repeatable local deployment.
- Keep resting AWS cost near $0/month using purely serverless, pay-per-request resources.
- Define all 5 DynamoDB table schemas and secondary indexes upfront in Terraform so later vertical slices do not require table recreation.
- Enforce strong security defaults: private S3 buckets (OAC + presigned URLs), Cognito invite-only pool, JWT authorizer at API Gateway, SSM `SecureString` for Gemini API key, and API Gateway throttling.

**Non-Goals:**
- Custom Route53 domain / ACM certificate provisioning by default (exposed only as optional Terraform variables for later enablement).
- CI/CD pipelines (GitHub Actions can be added later once local deployment is validated).
- Federated Google OAuth or passwordless magic-link auth (email + password via Cognito is the v1 contract).
- Populating wildlife catalog data or implementing Gemini AI calls (covered in changes 2 and 3).

## Decisions

### 1. Repository & Terraform Structure
- **Decision**: Organize Terraform into `infra/bootstrap/` (creates the remote S3 state bucket with native S3 lockfile support via Terraform >= 1.10 `use_lockfile = true`, versioning, SSE-S3 encryption, and public access block) and `infra/main/` (parameterized by `project_name`, `environment`, `aws_region = "us-east-1"`, `gemini_api_key_ssm_parameter_name = "/schoolhouse-rock-prod/gemini-api-key"`, optional `custom_domain_name` / `acm_certificate_arn`). Construct the SSM parameter ARN from `data.aws_caller_identity.current` and `var.gemini_api_key_ssm_parameter_name` (resolving to `arn:aws:ssm:us-east-1:904081141217:parameter/schoolhouse-rock-prod/gemini-api-key`) rather than reading the decrypted secret into Terraform state or managing the parameter lifecycle.
- **Alternatives Considered**:
  - *Local Terraform state*: Simpler initially, but fragile if working across machines or collaborating; a ~30-line bootstrap gives durable remote state cleanly.
  - *Separate DynamoDB state lock table*: No longer necessary on modern Terraform (`>= 1.10`) which supports native S3 `.tflock` locking (`use_lockfile = true`).
  - *Separate `dev`/`prod` directories from day 1*: Overkill for initial rollout; using `.tfvars` + workspace/key prefix supports adding `dev` later without duplicating HCL.

### 2. DynamoDB Table Design (5 Clean Tables, On-Demand)
- **Decision**: Provision 5 separate `PAY_PER_REQUEST` DynamoDB tables prefixed by `${project_name}-${environment}-`:
  1. `regions`: PK `region_id` (S) — region metadata (`display_name`, `center_lat`, `center_lng`, `default_zoom`, `bounds`, `is_active`).
  2. `species`: PK `scientific_name` (S, normalized lowercase slug e.g. `centropomus-undecimalis`) — global cached encyclopedia (`common_name`, `scientific_display_name`, `size_summary`, `weight_summary`, `blurb`, `safety_note`, `is_venomous_or_hazardous`, `citations`, `enriched_at`, `enrichment_version`).
  3. `region-species`: PK `region_id` (S), SK `scientific_name` (S) + GSI `by-dex-number` (PK `region_id`, SK `dex_number` N) — regional dex catalog (`dex_number`, `common_name`, `category`, `habitat_type` [`land`|`water`|`both`], `native_status` [`native`|`invasive`|`migratory`], `regional_habitat`, `regulation_note`, `is_bonus`, `region_enriched_at`).
  4. `user-unlocks`: PK `user_region_key` (S: `${user_id}#${region_id}`), SK `scientific_name` (S) — O(1) fetch of a user's unlocked dex entries (`first_seen_at`, `last_seen_at`, `sighting_count`, `trophy_photo_key`, `trophy_sighting_id`).
  5. `user-sightings`: PK `user_id` (S), SK `sighting_id` (S: ULID/timestamp-prefixed UUID for chronological sort) + GSI `by-user-region` (PK `user_region_key`, SK `observed_at` S) + GSI `by-user-species` (PK `user_species_key` `${user_id}#${scientific_name}`, SK `observed_at` S) — full sighting log (`region_id`, `scientific_name`, `photo_key`, `thumb_key`, `observed_at`, `created_at`, `lat`, `lng`, `location_label`, `notes`).
- **Alternatives Considered**:
  - *Single-table design*: Harder to inspect and evolve across 4 independent vertical slices; separate on-demand tables cost the same ($0 idle) and keep each Lambda's IAM permissions tightly scoped per table.
  - *Aurora Serverless v2 / RDS Postgres*: Adds VPC complexity and ~$15–$45+/month minimum baseline cost.

### 3. Auth & API Gateway Architecture
- **Decision**: AWS Cognito User Pool (`allow_admin_create_user_only = true`, username = email, password policy >= 8 chars with upper/lower/number) paired with an App Client (`USER_SRP_AUTH` + `ALLOW_REFRESH_TOKEN_AUTH`, no client secret for SPA). API Gateway HTTP API (v2) validates Cognito JWTs natively via a JWT Authorizer (`$context.authorizer.jwt.claims.sub` = `user_id`), enforcing default stage throttling (e.g., `throttling_burst_limit = 20`, `throttling_rate_limit = 10` req/s).
- **Frontend Auth Library**: `amazon-cognito-identity-js` (lightweight, zero Amplify bloat) wrapped in a thin React `AuthContext` handling `SIGN_IN`, `NEW_PASSWORD_REQUIRED`, token refresh, and `SIGN_OUT`.
- **Alternatives Considered**:
  - *Cognito Hosted UI*: Less control over the Coastal Field-Dex visual experience and adds redirect URI friction on mobile PWA standalone mode.
  - *Full AWS Amplify UI*: Heavy bundle size for a lightweight email+password form.

### 4. Backend Packaging & Local Deploy Script
- **Decision**: Python 3.12 Lambdas in `backend/` with shared `backend/shared/` package (`auth.py`, `responses.py`, `config.py`). A build helper packages each Lambda (or a shared Lambda layer / single zip bundle with per-route handlers) cleanly so `terraform apply` deploys updated code. `scripts/deploy.sh` runs backend build → `terraform apply` → writes `frontend/.env.production.local` from `terraform output -json` → `npm run build` → `aws s3 sync` (long cache on hashed assets, `no-cache` on `index.html` and `manifest.webmanifest`) → CloudFront invalidation.
- **Alternatives Considered**:
  - *AWS SAM / Serverless Framework alongside Terraform*: Splits IaC across two tools; keeping packaging + Terraform in one cohesive workflow avoids drift.

### 5. Frontend PWA Shell & Styling
- **Decision**: React 18+ + Vite + TypeScript + Tailwind CSS v4 (or v3) + `vite-plugin-pwa` (generating `manifest.webmanifest` and caching static shell assets, never caching authenticated API responses or private photo URLs). Coastal Field-Dex palette defined as semantic CSS custom properties / Tailwind theme tokens (deep Gulf navy, mangrove teal, sand surface, sunlit coral accents, high-contrast slate ink).

## Risks / Trade-offs

- **[Risk] CloudFront + S3 OAC SPA fallback masks real 404s for missing static assets** → Scope custom error response carefully (return `index.html` with 200 on 403/404 from S3 origin while API calls live on the separate API Gateway domain, so API 404s are never rewritten).
- **[Risk] Cognito SRP auth errors or forgotten passwords in invite-only mode** → Enable Cognito self-service forgot-password email flow (`email` recovery mechanism) so invited users can reset their own password without admin intervention.
- **[Risk] Gemini SSM SecureString value accidentally committed, stored in Terraform state, or destroyed by `terraform destroy`** → Do NOT create an `aws_ssm_parameter` resource or read the decrypted value via a Terraform data source; instead construct the parameter ARN from `var.gemini_api_key_ssm_parameter_name` (default `/schoolhouse-rock-prod/gemini-api-key`), pass only the parameter name as a Lambda environment variable, and grant least-privilege read-only `ssm:GetParameter` IAM permission on that exact ARN.
- **[Risk] Private photo bucket exposure** → Enforce `aws_s3_bucket_public_access_block` (all 4 flags true) and serve photos solely via short-lived presigned URLs in subsequent changes.

## Migration Plan

1. Operator runs `terraform init && terraform apply` inside `infra/bootstrap/` once to create the remote state S3 bucket.
2. Operator configures `infra/main/backend.hcl` (gitignored, generated from example) and confirms the existing SSM parameter `/schoolhouse-rock-prod/gemini-api-key` is reachable in `us-east-1`.
3. Operator runs `scripts/deploy.sh` to deploy backend, infrastructure, and frontend PWA.
4. Operator runs `scripts/invite_user.sh <email>` to invite the first user and verifies end-to-end login + `GET /me` against the CloudFront URL.
5. Rollback: `terraform destroy` cleanly tears down all Wildlife Dex resources without touching `/schoolhouse-rock-prod/gemini-api-key` or any other AWS workloads.
