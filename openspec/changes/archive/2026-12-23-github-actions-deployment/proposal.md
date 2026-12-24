# Proposal

## Why

Wildlife Dex currently relies solely on an operator running `./scripts/deploy.sh` from a local machine with local AWS credentials, with no automated pull-request verification or GitHub-driven deployment pipeline. Adding GitHub Actions CI/CD with keyless AWS OIDC authentication—matching the deployment pattern already established in the `schoolhouse-rock` repository in the same AWS account—enables automated testing, read-only Terraform plans on pull requests, and repeatable full-stack `prod` deployments on merge to `main` or manual dispatch without storing long-lived AWS keys in GitHub.

## What Changes

- Extend `infra/bootstrap/` to provision two repository-scoped GitHub Actions OIDC IAM roles for `Kevin-Cosgrove/wildlife_log`: a read-only `github_plan` role for pull-request Terraform plans and a `github_deploy` role scoped to the GitHub `prod` environment for full-stack deployments.
- Reference the AWS account's existing GitHub Actions OIDC identity provider (`token.actions.githubusercontent.com`, already provisioned by `schoolhouse-rock`) by default (`create_oidc_provider = false`), with an opt-in flag (`create_oidc_provider = true`) for fresh AWS accounts, preserving strict stack isolation.
- Add a GitHub Actions CI workflow (`.github/workflows/ci.yml`) triggered on pull requests and pushes to `main` that runs backend `pytest` tests, frontend typecheck/tests/build, Terraform format/validation checks for both `infra/bootstrap` and `infra/main`, and a read-only `terraform plan` on pull requests when OIDC repository variables are configured.
- Add a GitHub Actions deployment workflow (`.github/workflows/deploy.yml`) targeting the `prod` GitHub Environment on pushes to `main` and manual `workflow_dispatch` that authenticates via OIDC, packages the Python 3.12 Lambda artifact, applies `infra/main` Terraform changes, builds the React PWA using Terraform outputs, syncs assets to the private S3 hosting bucket with SPA/PWA cache-control headers, and invalidates CloudFront entrypoints.
- Retain `./scripts/deploy.sh` for repeatable local deployments and update `infra/README.md` with one-time GitHub Environment (`prod`) and repository variable setup instructions.

## Capabilities

### New Capabilities
<!-- None: CI/CD bootstrap IAM roles and automated AWS deployment belong to the existing aws-infrastructure capability. -->

### Modified Capabilities
- `aws-infrastructure`: Extend remote-state bootstrap requirements to provision repository-scoped GitHub Actions OIDC plan/deploy IAM roles without taking ownership of a pre-existing account OIDC provider, and add requirements for automated pull-request CI with read-only Terraform plans and keyless GitHub Actions `prod` full-stack deployments.

## Impact

- **Infrastructure (`infra/bootstrap/`)**: Adds `github_repo`, `github_environment`, and `create_oidc_provider` variables, IAM trust/permission policies and roles (`wildlife-dex-github-deploy-prod`, `wildlife-dex-github-plan-prod`), optional OIDC provider resource, and role ARN outputs. Does not modify `infra/main/` application resources or any external AWS resources (including the existing OIDC provider and `/schoolhouse-rock-prod/gemini-api-key` SSM parameter).
- **CI/CD (`.github/workflows/`)**: Adds `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` using `ubuntu-latest`, `astral-sh/setup-uv`, `actions/setup-node`, `hashicorp/setup-terraform`, and `aws-actions/configure-aws-credentials`.
- **Scripts & Docs (`scripts/`, `infra/README.md`)**: Ensures `scripts/build_backend.sh` runs cleanly in CI environments without requiring pre-populated local state, preserves `scripts/deploy.sh`, and documents GitHub Environment (`prod`) and variable configuration (`AWS_DEPLOY_ROLE_ARN`, `AWS_PLAN_ROLE_ARN`, `TF_STATE_BUCKET`, optional Terraform overrides).
