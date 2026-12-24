# Spec Delta

## Purpose

Defines the standalone AWS serverless infrastructure, remote Terraform state isolation, private photo storage lifecycle, secret management, API throttling, and repeatable deployment workflow for the Wildlife Dex application.

## ADDED Requirements

### Requirement: Standalone isolated AWS stack
The infrastructure definition SHALL provision all application cloud resources in `us-east-1` with environment-scoped names and tags without modifying resources belonging to other applications, referencing any pre-existing external secret solely in read-only mode via explicit configuration.

#### Scenario: Deploying into an account with existing apps
- **WHEN** an operator applies or destroys the infrastructure stack for an environment (for example `prod` or `dev`)
- **THEN** all application resources are managed with environment-scoped names and tags without creating, modifying, or deleting resources owned by other applications

### Requirement: Remote Terraform state bootstrap
The project SHALL include an isolated remote-state bootstrap configuration that provisions versioned, encrypted object storage for Terraform state before applying the main stack.

#### Scenario: Bootstrapping remote state for a new deployment
- **WHEN** an operator runs the state bootstrap configuration
- **THEN** an encrypted, versioned state bucket with public access blocked is created and outputs the backend configuration required by the main stack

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
