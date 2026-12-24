# Tasks

## 1. Repository Setup and Terraform State Bootstrap

- [x] 1.1 Create `.gitignore` covering Terraform state/tfvars, Python virtualenvs/build artifacts, Node `node_modules`/`.env*.local`, and build zips, and verify `git status` ignores generated files
- [x] 1.2 Create `infra/bootstrap/` Terraform configuration for the encrypted, versioned, public-access-blocked S3 state bucket in `us-east-1` with output values for `backend.hcl`, and verify `terraform init -backend=false && terraform validate` passes
- [x] 1.3 Document bootstrap, existing Gemini SSM parameter configuration (`/schoolhouse-rock-prod/gemini-api-key`), and environment deployment steps in `infra/README.md`, and verify every documented command matches the actual directory paths and variable names

## 2. Core AWS Infrastructure in Terraform (`infra/main/`)

- [x] 2.1 Configure `infra/main/` provider, S3 remote backend template (`backend.hcl.example`), and environment variables (`project_name`, `environment`, `aws_region`, `gemini_api_key_ssm_parameter_name` defaulting to `/schoolhouse-rock-prod/gemini-api-key`, optional custom domain/ACM variables), and verify `terraform init -backend=false && terraform validate` passes
- [x] 2.2 Define the 5 on-demand DynamoDB tables (`regions`, `species`, `region-species` with `by-dex-number` GSI, `user-unlocks`, `user-sightings` with `by-user-region` and `by-user-species` GSIs) in `infra/main/dynamodb.tf`, and verify key schemas match `design.md` via `terraform validate`
- [x] 2.3 Define the private wildlife photo S3 bucket (`infra/main/storage.tf`) with public access block, SSE-S3 encryption, browser upload CORS restricted to the web origin, and a 24-hour lifecycle expiration rule on `tmp/`, and verify `terraform validate` passes
- [x] 2.4 Define the static SPA S3 bucket and CloudFront distribution (`infra/main/frontend.tf`) with Origin Access Control (OAC), HTTPS redirect, and 403/404-to-`/index.html` SPA fallback, plus optional custom domain alias wiring, and verify `terraform validate` passes
- [x] 2.5 Define the invite-only Cognito User Pool (`allow_admin_create_user_only = true`, email login, password policy, email recovery) and SPA App Client in `infra/main/auth.tf`, and verify `terraform validate` passes
- [x] 2.6 Construct the read-only SSM parameter ARN local from `var.gemini_api_key_ssm_parameter_name` (without managing the parameter or reading its secret value into state), define the API Gateway HTTP API with Cognito JWT authorizer and stage throttling, and export Terraform outputs (`infra/main/api.tf`, `infra/main/outputs.tf`), and verify `terraform fmt -check -recursive infra/ && terraform validate` passes

## 3. Python 3.12 Backend Foundation and Session Endpoint

- [x] 3.1 Scaffold `backend/` (`pyproject.toml`, `backend/shared/auth.py`, `backend/shared/responses.py`, `backend/shared/config.py`) for JWT claim extraction (`sub` as `user_id`, `email`) and JSON response helpers, and verify `pytest` passes unit tests covering valid claims and missing-claim errors
- [x] 3.2 Implement `GET /me` Lambda handler (`backend/handlers/me.py`) returning verified `user_id` and `email`, wire it into `infra/main/api.tf` with least-privilege IAM role, and verify unit tests confirm HTTP 200 payload and HTTP 401 behavior on missing claims
- [x] 3.3 Create `scripts/build_backend.sh` to package Python Lambda code/dependencies into deterministic zip artifacts for Terraform, and verify running the script produces a valid zip containing handler and shared modules

## 4. Admin Tooling and Local Deployment Automation

- [x] 4.1 Create `scripts/invite_user.sh` using AWS CLI `cognito-idp admin-create-user` (with duplicate-user check and clear error output), and verify `bash -n scripts/invite_user.sh` and `--help` / dry-run argument validation pass
- [x] 4.2 Create `scripts/deploy.sh` to run backend build, `terraform apply`, generate `frontend/.env.production.local` from `terraform output -json`, build and sync the frontend to S3 with proper `Cache-Control` headers, and invalidate CloudFront, and verify `bash -n scripts/deploy.sh` passes

## 5. Coastal Field-Dex PWA Shell and Sign-In UI

- [x] 5.1 Scaffold `frontend/` with Vite, React, TypeScript, Tailwind CSS, React Router, and `vite-plugin-pwa` (manifest, standalone display mode, icons, safe caching excluding API and presigned photo URLs), and verify `npm run build` produces `dist/manifest.webmanifest` and valid bundle assets
- [x] 5.2 Define Coastal Field-Dex high-contrast theme tokens (ocean blues, mangrove greens, daylight-legible surfaces, >= 44px touch targets) and responsive mobile navigation shell (Dex, Log Sighting, Map, Account/Sign Out), and verify `npm run typecheck` and component render tests pass
- [x] 5.3 Implement `AuthContext` (`amazon-cognito-identity-js`), in-app email/password sign-in screen (with autofill attributes), `NEW_PASSWORD_REQUIRED` first-login password setup screen, forgot-password flow, and authenticated `GET /me` API client check, and verify unit/component tests cover sign-in, first-login password change, invalid credentials, and sign-out

## 6. End-to-End Integration Check

- [x] 6.1 Run `terraform fmt -check -recursive infra/`, `terraform validate` (bootstrap & main), backend `pytest`, and frontend `npm test && npm run build`, verifying all checks pass cleanly before AWS deployment
