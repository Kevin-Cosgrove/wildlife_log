# Spec Delta

## MODIFIED Requirements

### Requirement: Remote Terraform state bootstrap
The project SHALL include an isolated remote-state bootstrap configuration that provisions versioned, encrypted object storage for Terraform state and repository-scoped GitHub Actions OIDC IAM roles for read-only planning and production deployment before applying the main stack, referencing any pre-existing account GitHub OIDC identity provider without taking ownership of it by default.

#### Scenario: Bootstrapping remote state for a new deployment
- **WHEN** an operator runs the state bootstrap configuration with default settings in an AWS account that already has the GitHub Actions OIDC identity provider
- **THEN** an encrypted, versioned state bucket with public access blocked and separate repository-scoped plan and `prod` deploy IAM roles are created without modifying or taking ownership of the existing OIDC provider, and the configuration outputs the backend configuration required by the main stack alongside both IAM role ARNs

#### Scenario: Bootstrapping into a fresh AWS account without a GitHub OIDC provider
- **WHEN** an operator runs the state bootstrap configuration with OIDC provider creation explicitly enabled
- **THEN** the GitHub Actions OIDC identity provider is provisioned alongside the state bucket and scoped IAM roles

## ADDED Requirements

### Requirement: Automated pull-request CI and Terraform plan
The repository SHALL provide an automated continuous integration workflow on pull requests and pushes to `main` that runs backend tests, frontend type-checking, tests, and production builds, Terraform format and validation checks for both infrastructure stacks, and a read-only Terraform plan on pull requests when OIDC planning configuration is present.

#### Scenario: Pull request passes automated quality and infrastructure checks
- **WHEN** a pull request is opened or updated against `main` with OIDC planning variables configured
- **THEN** the CI workflow executes backend tests, frontend typecheck/tests/build, and Terraform formatting and validation, authenticates via the read-only GitHub OIDC plan role without long-lived AWS keys, packages the backend artifact, and runs `terraform plan` against the remote `prod` state

#### Scenario: Pull request runs before AWS OIDC variables are configured
- **WHEN** a pull request is opened or updated before `AWS_PLAN_ROLE_ARN` and `TF_STATE_BUCKET` repository variables are configured
- **THEN** backend tests, frontend checks, and offline Terraform format and validation checks still execute and succeed while the AWS-authenticated `terraform plan` steps are skipped cleanly

### Requirement: Keyless GitHub Actions OIDC deployment
The repository SHALL provide a GitHub Actions deployment workflow targeting the `prod` environment on pushes to `main` and manual dispatch that authenticates to AWS via short-lived OIDC credentials without storing static AWS access keys, applies Terraform infrastructure changes, builds and syncs the frontend PWA with generated runtime configuration, and invalidates cached SPA entrypoints.

#### Scenario: Push to main or manual dispatch deploys the full stack to prod
- **WHEN** commits are pushed to `main` or an operator triggers manual workflow dispatch for the deployment workflow
- **THEN** GitHub Actions runs in the `prod` environment with single-flight concurrency, exchanges a short-lived OIDC token for the scoped `prod` deploy role, builds the Python 3.12 Lambda package, applies `infra/main` against the shared remote S3 state, builds the React PWA using Terraform outputs, syncs static assets with immutable caching and entrypoints with no-cache headers to the private web bucket, and invalidates CloudFront entrypoints

#### Scenario: Deploy role cannot modify external applications or secrets
- **WHEN** the `prod` GitHub Actions deploy role executes Terraform apply and frontend sync
- **THEN** its IAM permissions are restricted to Wildlife Dex infrastructure resources and state storage without write access to other applications' buckets, tables, roles, or the read-only external Gemini SSM parameter

#### Scenario: Untrusted branch attempts to assume the deploy role
- **WHEN** a workflow run outside the authorized repository and `prod` environment attempts to assume the deployment IAM role via OIDC
- **THEN** AWS STS rejects the role assumption request
