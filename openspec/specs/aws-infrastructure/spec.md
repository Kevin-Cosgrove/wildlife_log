# aws-infrastructure Specification

## Purpose

Defines the standalone AWS serverless infrastructure, remote Terraform state isolation, private photo storage lifecycle, secret management, API throttling, and repeatable deployment workflow for the Wildlife Dex application.

## Requirements

### Requirement: Standalone isolated AWS stack
The infrastructure definition SHALL provision all application cloud resources in `us-east-1` with environment-scoped names and tags without modifying resources belonging to other applications, referencing any pre-existing external secret solely in read-only mode via explicit configuration.

#### Scenario: Deploying into an account with existing apps
- **WHEN** an operator applies or destroys the infrastructure stack for an environment (for example `prod` or `dev`)
- **THEN** all application resources are managed with environment-scoped names and tags without creating, modifying, or deleting resources owned by other applications

### Requirement: Remote Terraform state bootstrap
The project SHALL include an isolated remote-state bootstrap configuration that provisions versioned, encrypted object storage for Terraform state and repository-scoped GitHub Actions OIDC IAM roles for read-only planning and production deployment before applying the main stack, referencing any pre-existing account GitHub OIDC identity provider without taking ownership of it by default.

#### Scenario: Bootstrapping remote state for a new deployment
- **WHEN** an operator runs the state bootstrap configuration with default settings in an AWS account that already has the GitHub Actions OIDC identity provider
- **THEN** an encrypted, versioned state bucket with public access blocked and separate repository-scoped plan and `prod` deploy IAM roles are created without modifying or taking ownership of the existing OIDC provider, and the configuration outputs the backend configuration required by the main stack alongside both IAM role ARNs

#### Scenario: Bootstrapping into a fresh AWS account without a GitHub OIDC provider
- **WHEN** an operator runs the state bootstrap configuration with OIDC provider creation explicitly enabled
- **THEN** the GitHub Actions OIDC identity provider is provisioned alongside the state bucket and scoped IAM roles

### Requirement: Serverless persistence tables provisioned
The infrastructure SHALL provision on-demand NoSQL tables supporting multi-region wildlife metadata, global species caching, user unlocks, and user sightings (`Regions`, `Species`, `RegionSpecies`, `UserUnlocks`, `UserSightings`) with secondary indexes required for regional catalog ordering and per-user sighting queries.

#### Scenario: Tables ready for multi-region and per-user access
- **WHEN** the main infrastructure stack finishes applying
- **THEN** all five tables exist in on-demand billing mode with point-in-time recovery configurable and required indexes active

### Requirement: Private photo storage with abandoned upload cleanup
The infrastructure SHALL provision a private object storage bucket for wildlife photos that blocks all public access, enforces encryption at rest, allows browser uploads from the web origin, and expires objects under the temporary upload prefix (`tmp/`) after 24 hours.

#### Scenario: Direct public access to a stored photo is rejected
- **WHEN** an unauthenticated HTTP request attempts to fetch an object directly from the photo bucket URL
- **THEN** storage access is denied with an authorization error

#### Scenario: Abandoned temporary upload expires automatically
- **WHEN** a photo is uploaded to the `tmp/` prefix and never confirmed into a permanent sighting path
- **THEN** the storage lifecycle policy deletes the temporary object after 24 hours

### Requirement: Static SPA web hosting behind HTTPS CDN
The infrastructure SHALL host the compiled frontend assets in a private bucket served exclusively over HTTPS through a CDN with SPA client-side route fallback and optional custom domain support.

#### Scenario: Accessing a client-side route directly
- **WHEN** a user navigates directly to a deep link path such as `/map` or `/species/centropomus-undecimalis`
- **THEN** the CDN serves the SPA entrypoint (`index.html`) over HTTPS so client-side routing resolves the view

### Requirement: Throttled HTTP API and secret storage
The infrastructure SHALL expose an HTTPS API gateway with rate and burst throttling limits, CORS restricted to the web origin, and a configurable read-only reference to an existing encrypted secret parameter for the external AI provider API key without embedding secrets in code or Terraform state.

#### Scenario: Exceeding API rate limits
- **WHEN** a client exceeds the configured API request burst or steady-state rate limit
- **THEN** the API gateway rejects excess requests with HTTP 429

#### Scenario: AI API key read securely without stack ownership
- **WHEN** a backend function needs the external AI provider key
- **THEN** the key is read at runtime from the configured encrypted SSM parameter via least-privilege read-only IAM permissions, and the stack never overwrites or destroys that parameter

### Requirement: Repeatable local deployment workflow
The project SHALL provide a local deployment script that validates and applies infrastructure changes, builds and uploads frontend assets with generated runtime configuration, and invalidates cached SPA entrypoints.

#### Scenario: Running the local deploy script
- **WHEN** an operator invokes the deployment script for a configured environment
- **THEN** the backend artifacts are packaged, infrastructure outputs are synchronized into frontend build configuration, static assets are synced to hosting storage, and CDN cache invalidation is triggered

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
