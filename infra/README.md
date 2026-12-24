# Wildlife Dex AWS Infrastructure

Standalone, serverless AWS infrastructure in `us-east-1` managed by Terraform (`>= 1.10`).
All application resources are isolated by `project_name` and `environment` without modifying any other applications in the AWS account.

## Prerequisites

- Terraform `>= 1.10.0`
- AWS CLI configured with credentials for the target account (`us-east-1`)
- Python `3.12+`
- Node.js `22+` and `npm`
- Existing Gemini API key stored in AWS SSM Parameter Store (default path: `/schoolhouse-rock-prod/gemini-api-key`)

## 1. One-Time Remote State & GitHub OIDC Bootstrap

Create the encrypted, versioned S3 bucket used to store Terraform state (with native S3 lockfiles) and the repository-scoped GitHub Actions OIDC IAM roles (`wildlife-dex-github-plan-prod` and `wildlife-dex-github-deploy-prod`):

```bash
cd infra/bootstrap
terraform init
terraform apply
terraform output -raw backend_hcl_snippet > ../main/backend.hcl
terraform output state_bucket_name
terraform output github_plan_role_arn
terraform output github_deploy_role_arn
```

Bootstrap OIDC variables (all have sensible defaults for this repository):
- `github_repo` (default: `Kevin-Cosgrove/wildlife_log`) — GitHub repository authorized to assume the OIDC roles.
- `github_environment` (default: `prod`) — GitHub Actions environment authorized to assume the deploy role.
- `create_oidc_provider` (default: `false`) — leaves any pre-existing account-level `token.actions.githubusercontent.com` OIDC provider untouched (for example when shared with another stack in the same AWS account). Pass `-var="create_oidc_provider=true"` only when bootstrapping a fresh AWS account that does not yet have a GitHub Actions OIDC provider.
- `route53_zone_id` (default: `null`) — optional Route 53 Public Hosted Zone ID (e.g., `Z0123456789ABCDEF`) created when you register a dedicated domain in Route 53 Domains. When set, attaches a zone-scoped DNS and tag-scoped ACM IAM policy (`wildlife-dex-github-deploy-dns`) to the `prod` deploy role without granting access to any other hosted zones in the AWS account:

```bash
cd infra/bootstrap
terraform apply -var="route53_zone_id=Z0123456789ABCDEF"
```

Key bootstrap outputs:
- `state_bucket_name` / `state_bucket_arn` — S3 bucket storing remote Terraform state and native S3 lockfiles.
- `backend_hcl_snippet` — backend configuration for local `infra/main/backend.hcl`.
- `github_plan_role_arn` — read-only OIDC role ARN for pull-request `terraform plan`.
- `github_deploy_role_arn` — resource-scoped `prod` OIDC role ARN for GitHub Actions deployments (no SSM permissions).

`infra/main/backend.hcl` is gitignored so account-specific bucket names are never committed.

## 2. Configure Environment Variables

Copy the example variables file in `infra/main/`:

```bash
cd infra/main
cp terraform.tfvars.example terraform.tfvars
```

Key variables:
- `project_name` (default: `wildlife-dex`)
- `environment` (default: `prod`)
- `aws_region` (default: `us-east-1`)
- `gemini_api_key_ssm_parameter_name` (default: `/schoolhouse-rock-prod/gemini-api-key`) — referenced **read-only** via IAM ARN; Terraform never creates, reads, modifies, or destroys this parameter.
- `gemini_model` (default: `gemini-3.8-flash`) — Gemini Developer API model ID wired into the `identify` and `sightings` Lambda functions as `GEMINI_MODEL` (compatible with Gemini 3.x Flash models such as `gemini-3.8-flash` and `gemini-3.5-flash-lite`).
- `custom_domain_name` / `route53_zone_id` (optional, `null` by default to use the CloudFront default HTTPS URL; when both are set, Terraform automates ACM TLS issuance, DNS validation, apex/`www` alias records, and canonical 301 redirection to `https://<custom_domain_name>`)
- `acm_certificate_arn` (optional bring-your-own ACM certificate ARN in `us-east-1` when `custom_domain_name` is set without `route53_zone_id`)

Verify the SSM parameter exists before deploying AI features:

```bash
aws ssm get-parameter --region us-east-1 --name "/schoolhouse-rock-prod/gemini-api-key" --query "Parameter.ARN" --output text
```

## 3. GitHub Actions CI/CD Setup (Recommended)

Wildlife Dex uses keyless AWS OIDC authentication in GitHub Actions (no static AWS access keys stored in GitHub Secrets). Both GitHub Actions and local `./scripts/deploy.sh` share the exact same S3 remote state (`key = "wildlife-dex/prod/terraform.tfstate"`, `use_lockfile = true`).

### One-Time GitHub Configuration

1. **Create the `prod` GitHub Environment** (`Settings → Environments → New environment → prod`):
   - Under **Deployment branches and tags**, restrict deployments to **Selected branches and tags** → `main`.
   - (Optional) Add required reviewers if you want manual approval before production deployments.
   - Add the **Environment variable**:
     - `AWS_DEPLOY_ROLE_ARN` = `terraform -chdir=infra/bootstrap output -raw github_deploy_role_arn`
2. **Add Repository variables** (`Settings → Secrets and variables → Actions → Variables`):
   - `TF_STATE_BUCKET` = `terraform -chdir=infra/bootstrap output -raw state_bucket_name`
   - `AWS_PLAN_ROLE_ARN` = `terraform -chdir=infra/bootstrap output -raw github_plan_role_arn`
   - Optional overrides (leave unset to use `infra/main/variables.tf` defaults):
     - `GEMINI_API_KEY_SSM_PARAMETER_NAME`
     - `GEMINI_MODEL`
     - `CUSTOM_DOMAIN_NAME`
     - `ROUTE53_ZONE_ID`
     - `ACM_CERTIFICATE_ARN`

Keeping `AWS_DEPLOY_ROLE_ARN` scoped to the `prod` environment ensures pull-request jobs cannot access or assume the deployment role, while `TF_STATE_BUCKET` and `AWS_PLAN_ROLE_ARN` are available to pull-request Terraform plans.

### Automated Workflows

- **CI (`.github/workflows/ci.yml`)** — runs on every `pull_request` and `push` to `main`:
  - `backend`: `uv sync --extra dev` and `uv run pytest` in `backend/`.
  - `frontend`: `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` in `frontend/`.
  - `terraform`: `terraform fmt -recursive -check infra/` and offline `terraform validate` for `infra/bootstrap` and `infra/main`. On pull requests when `AWS_PLAN_ROLE_ARN` and `TF_STATE_BUCKET` are set, authenticates via OIDC, packages `backend/dist/backend.zip` (`uv sync --frozen --no-dev` + `./scripts/build_backend.sh`), and runs a read-only `terraform plan` against `prod` state.
- **Production Deploy (`.github/workflows/deploy.yml`)** — runs on `push` to `main` and manual `workflow_dispatch` (serialized via `concurrency: deploy-prod`):
  - Enters the `prod` GitHub Environment and assumes `AWS_DEPLOY_ROLE_ARN` via OIDC.
  - Packages the `x86_64` Python 3.12 Lambda bundle on `ubuntu-latest` (`uv sync --frozen --no-dev` + `./scripts/build_backend.sh`).
  - Initializes remote state and runs `terraform apply -auto-approve` in `infra/main`.
  - Builds the React PWA with `VITE_AWS_REGION`, `VITE_API_ENDPOINT`, `VITE_COGNITO_USER_POOL_ID`, and `VITE_COGNITO_CLIENT_ID` from Terraform outputs.
  - Syncs hashed assets to the private S3 bucket with immutable caching, uploads `index.html`, `manifest.webmanifest`, `sw.js`, and `registerSW.js` with `no-cache, no-store, must-revalidate`, invalidates those CloudFront paths, and publishes the live URL to the workflow step summary.

## 4. Local Build & Deploy (`./scripts/deploy.sh`)

You can still deploy locally from any workstation with operator AWS credentials and `infra/main/backend.hcl`:

```bash
./scripts/deploy.sh prod
```

This script:
1. Packages Python 3.12 Lambda artifacts (`scripts/build_backend.sh`).
2. Initializes and applies `infra/main/` using `infra/main/backend.hcl`.
3. Exports Terraform outputs into `frontend/.env.production.local`.
4. Builds the React PWA (`frontend/`) and syncs assets to the private S3 hosting bucket with proper `Cache-Control` headers.
5. Triggers a CloudFront cache invalidation for `/index.html`, `/manifest.webmanifest`, and `/sw.js`.

> **Note:** Regional catalog seeding (`scripts/seed_region.py`) remains an explicit operator CLI step and is not run automatically during deploys. If Lambda architecture is ever changed from `x86_64` to `arm64`, update the packaging step in both workflows accordingly.

## 5. Custom Domain Setup (Route 53 + ACM)

Wildlife Dex supports a dedicated apex custom domain (for example `wildlifedex.com`) for the web PWA while keeping API Gateway on its behind-the-scenes HTTPS endpoint and leaving the Route 53 hosted zone out of Terraform's destroy lifecycle.

1. **Register the domain in AWS Route 53** (AWS Console → Route 53 → Registered domains). AWS automatically creates a Public Hosted Zone for the domain. Copy its **Hosted Zone ID** (e.g., `Z0123456789ABCDEF`).
2. **Grant zone-scoped DNS and ACM permissions to the GitHub deploy role (one-time local step):**
   ```bash
   cd infra/bootstrap
   terraform apply -var="route53_zone_id=Z0123456789ABCDEF"
   ```
   This attaches `wildlife-dex-github-deploy-dns` scoped strictly to that single hosted zone ARN and Wildlife Dex-tagged ACM certificates, without touching any other hosted zones in the AWS account.
3. **Configure deployment variables:**
   - **GitHub Actions** (`Settings → Secrets and variables → Actions → Variables`): set `CUSTOM_DOMAIN_NAME` (e.g., `wildlifedex.com`, without `https://` or `www.`) and `ROUTE53_ZONE_ID` (`Z0123456789ABCDEF`). Leave `ACM_CERTIFICATE_ARN` unset.
   - **Local deploys** (`infra/main/terraform.tfvars`): set `custom_domain_name` and `route53_zone_id` matching the same values.
4. **Deploy:** Push to `main`, trigger the `Deploy Prod` workflow manually, or run `./scripts/deploy.sh prod`. Terraform reads the hosted zone, requests and DNS-validates a `us-east-1` ACM certificate for `<domain>` and `www.<domain>`, configures CloudFront aliases and a `cloudfront-js-2.0` viewer-request function that 301-redirects `www.<domain>` and `*.cloudfront.net` to `https://<domain>`, creates apex and `www` `A`/`AAAA` alias records, and updates API Gateway and S3 photo-upload CORS to `https://<domain>`.
5. **Existing PWA user cutover:** Browser `localStorage` sessions and installed PWAs are tied to origin. After switching from `*.cloudfront.net` to your custom domain, any family member who previously installed the app from `*.cloudfront.net` should open `https://<domain>`, sign in once, and re-add the app to their phone's Home Screen.

To roll back to the default `*.cloudfront.net` URL, unset `CUSTOM_DOMAIN_NAME` and `ROUTE53_ZONE_ID` and re-deploy; the Route 53 hosted zone remains intact.

## 6. Invite Users

The Cognito User Pool is invite-only (self-signup disabled). Invite a user by email:

```bash
./scripts/invite_user.sh dad@example.com --env prod
```

## 7. Teardown

To remove all Wildlife Dex resources cleanly (without affecting `/schoolhouse-rock-prod/gemini-api-key`, your Route 53 hosted zone, or any other AWS apps):

```bash
cd infra/main
terraform destroy
```
