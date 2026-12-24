# Design

## Context

See [proposal.md](proposal.md) for motivation and capability scope.

Currently, Wildlife Dex manages AWS infrastructure across two Terraform roots (`infra/bootstrap/` for the remote S3 state bucket with native S3 lockfiles, and `infra/main/` for Cognito, DynamoDB, S3, CloudFront, API Gateway, and Python 3.12 Lambda functions) and deploys exclusively via local `./scripts/deploy.sh`.

Two account-level constraints shape this design:
1. Wildlife Dex deploys into the same AWS account (`us-east-1`) as the user's existing `schoolhouse-rock` application. `schoolhouse-rock/infra/bootstrap/` already created the single account-level GitHub Actions OIDC identity provider (`https://token.actions.githubusercontent.com`) and owns the `/schoolhouse-rock-prod/gemini-api-key` SSM parameter.
2. `openspec/specs/aws-infrastructure/spec.md` requires strict stack isolation: Wildlife Dex must never create, modify, or destroy resources owned by other applications, and must reference `/schoolhouse-rock-prod/gemini-api-key` strictly read-only.

## Goals / Non-Goals

**Goals:**
- Replicate the keyless GitHub Actions OIDC pattern used in `schoolhouse-rock` (two separate bootstrap-provisioned IAM roles: read-only plan and `prod` deploy) while hardening cross-app IAM isolation and avoiding OIDC provider ownership conflicts.
- Run automated backend tests, frontend typecheck/tests/build, Terraform format/validate, and read-only PR `terraform plan` in `.github/workflows/ci.yml`.
- Run automated full-stack `prod` deployments (Lambda build -> Terraform apply -> React PWA build -> S3 sync -> CloudFront invalidation) in `.github/workflows/deploy.yml` on push to `main` and `workflow_dispatch`, using GitHub Environment `prod` and serialized concurrency.
- Share the exact same S3 remote Terraform state (`key = "wildlife-dex/prod/terraform.tfstate"`, `use_lockfile = true`) between GitHub Actions and local `./scripts/deploy.sh`.

**Non-Goals:**
- Supporting multiple AWS environments (`dev`, `staging`) in GitHub Actions (single `prod` environment only).
- Running regional catalog seeding (`scripts/seed_region.py`) automatically during deploys (remains an explicit operator CLI action).
- Changing `infra/main/` application architecture, Lambda architecture (`x86_64`), or replacing `./scripts/deploy.sh` for local runs.
- Creating or managing the GitHub Environment (`prod`) or GitHub repository variables via Terraform (documented as one-time GitHub UI/CLI setup steps in `infra/README.md`).

## Decisions

### 1. Reference Existing Account GitHub OIDC Provider by Default (`create_oidc_provider = false`)
- **Decision**: Add `variable "create_oidc_provider"` (default `false`) to `infra/bootstrap/variables.tf`. When `false`, construct `arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com` directly without managing an `aws_iam_openid_connect_provider` resource. When `true` (for fresh AWS accounts), create the provider resource.
- **Rationale**: AWS allows only one OIDC provider per URL per account. Because `schoolhouse-rock` already manages `token.actions.githubusercontent.com` in this account, attempting to create it by default would fail on `terraform apply`, and importing it would violate stack isolation (creating risk on destroy).
- **Alternatives considered**:
  - `data "aws_iam_openid_connect_provider"`: Requires the provider to exist during `terraform plan` even in fresh accounts; ARN construction works cleanly with the conditional `count` resource and matches `schoolhouse-rock`'s own `create_oidc_provider = false` fallback.
  - Long-lived IAM user keys in GitHub Secrets: Rejected for security hygiene and inconsistency with `schoolhouse-rock`.

### 2. Separate `github_plan` and `github_deploy` OIDC Roles with Environment-Scoped Deploy Trust
- **Decision**: Provision two IAM roles in `infra/bootstrap/main.tf`:
  - `${var.project_name}-github-plan-prod`: OIDC `sub` condition allows `repo:${var.github_repo}:pull_request` and `repo:${var.github_repo}:ref:refs/heads/main` (plus `${owner}@*/${repo}@*` variants for GitHub repository rename/ruleset compatibility, mirroring `schoolhouse-rock`). Permissions: AWS managed `ReadOnlyAccess` plus S3 state-bucket read/write/delete (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`) scoped solely to `aws_s3_bucket.tfstate.arn` for native S3 state lockfiles during `terraform plan`.
  - `${var.project_name}-github-deploy-prod`: OIDC `sub` condition restricted to `repo:${var.github_repo}:environment:${var.github_environment}` (default `prod`, plus the `@*` variant). Because `.github/workflows/deploy.yml` sets `environment: prod`, GitHub OIDC emits the `environment:prod` subject claim for both `push` to `main` and `workflow_dispatch`.
- **Rationale**: Separating plan from deploy prevents pull requests from ever obtaining write permissions. Binding the deploy role to the `prod` GitHub Environment lets GitHub enforce branch protection (`main` only) and optional manual approval gates before an OIDC token for `environment:prod` is even minted.
- **Alternatives considered**:
  - Scoping deploy trust only to `ref:refs/heads/main` without a GitHub Environment: Cannot use GitHub Environment protection rules or environment-scoped variables, and fails if `environment: prod` is declared on the job (since GitHub replaces `ref:...` with `environment:<name>` in the OIDC `sub` claim whenever `environment:` is set).

### 3. Resource-Scoped Least-Privilege IAM Policy for the Deploy Role
- **Decision**: Grant `wildlife-dex-github-deploy-prod` permissions strictly for services `infra/main/` manages, scoped by `${var.project_name}-*` ARN prefixes wherever AWS supports resource-level naming:
  - **S3**: State bucket (`aws_s3_bucket.tfstate.arn` and `/*`) plus Wildlife Dex application buckets (`arn:aws:s3:::${var.project_name}-*` and `/*`).
  - **IAM**: Role and inline/attached policy management (`CreateRole`, `DeleteRole`, `GetRole`, `UpdateRole`, `TagRole`, `UntagRole`, `ListRolePolicies`, `ListAttachedRolePolicies`, `PutRolePolicy`, `GetRolePolicy`, `DeleteRolePolicy`, `AttachRolePolicy`, `DetachRolePolicy`, `PassRole`, `ListInstanceProfilesForRole`) scoped strictly to `arn:aws:iam::${account_id}:role/${var.project_name}-*`.
  - **DynamoDB**: `dynamodb:*` scoped to `arn:aws:dynamodb:${var.aws_region}:${account_id}:table/${var.project_name}-*` and indexes.
  - **Lambda**: `lambda:*` scoped to `arn:aws:lambda:${var.aws_region}:${account_id}:function:${var.project_name}-*`.
  - **CloudWatch Logs**: Log group management scoped to `arn:aws:logs:${var.aws_region}:${account_id}:log-group:/aws/lambda/${var.project_name}-*` (plus `logs:DescribeLogGroups` on `*` as required by the AWS provider).
  - **Services with AWS-generated resource IDs**: `apigateway:*`, `cloudfront:*`, `cognito-idp:*`, plus read-only `acm:DescribeCertificate` and `acm:ListCertificates` (for optional custom domains) on `*`.
  - **Explicit exclusions**: No `ssm:*` write or read permissions (Terraform only formats the SSM parameter ARN string for Lambda policies), no `route53:*`, `bedrock:*`, `budgets:*`, or `sns:*`.
- **Rationale**: Directly enforces the `aws-infrastructure` isolation requirement—even a misconfigured change cannot overwrite `schoolhouse-rock` S3 buckets, DynamoDB tables, Lambdas, IAM roles, or `/schoolhouse-rock-prod/gemini-api-key`.

### 4. CI Workflow Structure (`.github/workflows/ci.yml`)
- **Decision**: Run three parallel jobs on `pull_request` and `push` to `main`:
  - `backend`: `astral-sh/setup-uv` (Python 3.12), `uv sync --extra dev` in `backend/`, `uv run pytest`.
  - `frontend`: `actions/setup-node` (Node 22, npm cache on `frontend/package-lock.json`), `npm ci`, `npm run typecheck`, `npm test`, `npm run build` in `frontend/`.
  - `terraform`: `hashicorp/setup-terraform` (`1.10.5`), `terraform fmt -recursive -check infra/`, offline `terraform init -backend=false && terraform validate` in both `infra/bootstrap` and `infra/main`. On `pull_request` when `vars.AWS_PLAN_ROLE_ARN != '' && vars.TF_STATE_BUCKET != ''`: configure OIDC with `AWS_PLAN_ROLE_ARN`, install Python runtime dependencies (`uv sync --frozen --no-dev` in `backend/`), run `./scripts/build_backend.sh`, run `terraform init` in `infra/main` with inline `-backend-config` arguments matching `backend_hcl_snippet`, and run `terraform plan -no-color -var="environment=prod"` (forwarding optional custom domain / SSM parameter vars only if set).
- **Rationale**: Matches `schoolhouse-rock`'s CI ergonomics while reflecting Wildlife Dex's actual toolchain (note: Wildlife Dex currently has no `ruff`/`mypy`/`eslint` scripts configured, so CI runs the real existing commands: `pytest`, `npm run typecheck`, `npm test`, `npm run build`). Gating the PR plan steps on non-empty repository variables ensures PR checks pass before the one-time bootstrap variables are added in GitHub.

### 5. Deploy Workflow Structure (`.github/workflows/deploy.yml`)
- **Decision**:
  - Triggers: `push` to `branches: [main]` and `workflow_dispatch`.
  - Concurrency: `group: deploy-prod`, `cancel-in-progress: false` to serialize Terraform state operations and prevent half-applied deployments.
  - Job `deploy` uses `environment: prod` and `permissions: { contents: read, id-token: write }`.
  - Steps:
    1. Authenticate via `aws-actions/configure-aws-credentials@v4` with `role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}` and `aws-region: us-east-1`.
    2. Set up `uv` (Python 3.12), Node 22, and Terraform `1.10.5`.
    3. Package backend on `ubuntu-latest` (`x86_64`, matching Wildlife Dex's `x86_64` Python 3.12 Lambdas): `uv sync --frozen --no-dev` in `backend/` followed by `./scripts/build_backend.sh`.
    4. Run `terraform init` in `infra/main` with inline `-backend-config` (`bucket=${{ vars.TF_STATE_BUCKET }}`, `key=wildlife-dex/prod/terraform.tfstate`, `region=us-east-1`, `encrypt=true`, `use_lockfile=true`) and `terraform apply -auto-approve -no-color -var="environment=prod"` (forwarding optional vars `GEMINI_API_KEY_SSM_PARAMETER_NAME`, `CUSTOM_DOMAIN_NAME`, `ACM_CERTIFICATE_ARN` when non-empty). Export `aws_region`, `api_endpoint`, `cognito_user_pool_id`, `cognito_user_pool_client_id`, `web_bucket_name`, `cloudfront_distribution_id`, and `web_url` to `$GITHUB_OUTPUT`.
    5. Build React PWA in `frontend/` (`npm ci && npm run build`) with `VITE_AWS_REGION`, `VITE_API_ENDPOINT`, `VITE_COGNITO_USER_POOL_ID`, and `VITE_COGNITO_CLIENT_ID` passed as environment variables (Vite injects `VITE_*` env vars directly without creating `.env.production.local`).
    6. Sync `frontend/dist/` to `s3://${web_bucket_name}/` with the exact same cache-control split as `scripts/deploy.sh`: `--delete` and `public, max-age=31536000, immutable` excluding `index.html`, `manifest.webmanifest`, `sw.js`, `registerSW.js`, followed by explicit `no-cache, no-store, must-revalidate` uploads for each present entrypoint.
    7. Invalidate CloudFront for `/index.html`, `/manifest.webmanifest`, `/sw.js`, and `/registerSW.js`.
    8. Publish `web_url` to `$GITHUB_STEP_SUMMARY`.
- **Rationale**: Keeps `deploy.yml` self-contained, transparent in Actions logs, and aligned with `scripts/deploy.sh` (which remains intact for local operator runs). Using inline `-backend-config` flags eliminates any need to commit `backend.hcl` while hitting the exact same remote state key.

### 6. GitHub Variable Placement
- **Decision**:
  - **Repository variables** (Settings -> Secrets and variables -> Actions -> Variables): `TF_STATE_BUCKET`, `AWS_PLAN_ROLE_ARN`, and optional overrides (`GEMINI_API_KEY_SSM_PARAMETER_NAME`, `CUSTOM_DOMAIN_NAME`, `ACM_CERTIFICATE_ARN`). Repository scope makes them available to both PR workflows (which do not enter the `prod` environment) and the `prod` deploy workflow.
  - **`prod` Environment variable** (Settings -> Environments -> `prod`): `AWS_DEPLOY_ROLE_ARN` (and deployment branch rule restricted to `main`).
- **Rationale**: Prevents pull-request jobs from even seeing `AWS_DEPLOY_ROLE_ARN` while ensuring `TF_STATE_BUCKET` and `AWS_PLAN_ROLE_ARN` are available to PR Terraform plans without duplicating values.

## Risks / Trade-offs

- **[Risk] OIDC `sub` claim mismatch blocks `deploy.yml` authentication** → Explicitly bind `github_deploy` trust policy to `repo:${var.github_repo}:environment:${var.github_environment}` (matching `environment: prod` in `deploy.yml`), and document restricting the `prod` GitHub Environment to the `main` branch in `infra/README.md`.
- **[Risk] `terraform apply` in `deploy.yml` fails if `aws_iam_role_policy` misses a Terraform provider read/tag action** → Verify the full list of resource types in `infra/main/*.tf` (`aws_apigatewayv2_*`, `aws_cloudfront_*`, `aws_cognito_user_pool*`, `aws_dynamodb_table`, `aws_iam_role*`, `aws_lambda_*`, `aws_cloudwatch_log_group`, `aws_s3_bucket*`) and include required `List*`/`Describe*`/`Tag*` permissions before first live apply.
- **[Risk] `infra/main/backend.hcl` formatting drift between `bootstrap` output and CI `-backend-config` flags** → Keep `key = "${var.project_name}/prod/terraform.tfstate"`, `region = "${var.aws_region}"`, `encrypt = true`, `use_lockfile = true` identical in `infra/bootstrap/outputs.tf` and both GitHub workflows.
- **[Risk] `scripts/build_backend.sh` native wheel compatibility if Lambda architecture ever changes** → Wildlife Dex Lambdas default to `x86_64` on Python 3.12, which matches `ubuntu-latest` runners directly; document this assumption so any future switch to `arm64` updates the build step accordingly.
- **[Risk] Duplicate cache-control logic between `scripts/deploy.sh` and `.github/workflows/deploy.yml`** → Keep the excluded entrypoint list (`index.html`, `manifest.webmanifest`, `sw.js`, `registerSW.js`) synchronized and covered in review/tasks.

## Migration Plan

1. **Apply updated `infra/bootstrap/` locally** (one-time, with operator AWS credentials):
   - Verify `terraform -chdir=infra/bootstrap plan` shows only additive IAM roles/policies (zero changes to the existing S3 state bucket and zero creation of the pre-existing GitHub OIDC provider since `create_oidc_provider = false`).
   - Run `terraform -chdir=infra/bootstrap apply` and record `state_bucket_name`, `github_plan_role_arn`, and `github_deploy_role_arn`.
2. **Configure GitHub repository and `prod` environment**:
   - Create GitHub Environment `prod` with deployment branch restriction limited to `main`.
   - Set Repository Variables: `TF_STATE_BUCKET`, `AWS_PLAN_ROLE_ARN` (and optional overrides if non-default).
   - Set `prod` Environment Variable: `AWS_DEPLOY_ROLE_ARN`.
3. **Validate end-to-end**:
   - Open a test pull request to confirm `.github/workflows/ci.yml` passes backend tests, frontend checks, Terraform validation, and OIDC read-only `terraform plan`.
   - Merge to `main` (or trigger `workflow_dispatch`) to confirm `.github/workflows/deploy.yml` authenticates via OIDC and completes a full-stack deploy.
4. **Rollback**:
   - Disable or remove `.github/workflows/deploy.yml` and continue using `./scripts/deploy.sh prod` locally; removing the bootstrap IAM roles does not affect the remote Terraform state bucket or any running `infra/main/` resources.
