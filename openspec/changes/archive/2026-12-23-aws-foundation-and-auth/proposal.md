# Proposal

## Why

Before building the Southwest Florida Wildlife Dex catalog, AI identification pipeline, or sightings map, the project needs a standalone, low-cost AWS cloud foundation and private invite-only authentication. Provisioning all core cloud infrastructure via Terraform and establishing an installable mobile-first PWA shell with Cognito login lets your dad and future invited users authenticate securely on their phones while keeping this app completely isolated from any existing AWS deployments.

## What Changes

- Provision a standalone Terraform stack in `us-east-1` with a lightweight S3 remote state bootstrap and environment parameterization (single environment initially, ready for `dev`/`prod` later).
- Provision core AWS resources:
  - DynamoDB on-demand tables (`Regions`, `Species`, `RegionSpecies`, `UserUnlocks`, `UserSightings`) ready for multi-region and per-user data.
  - Private S3 bucket for user-uploaded wildlife photos with CORS and a 24-hour lifecycle expiration rule for abandoned temporary uploads (`tmp/`).
  - Static web hosting S3 bucket behind CloudFront (OAC) with SPA routing support and an optional custom domain variable.
  - API Gateway HTTP API with Cognito JWT authorizer, rate throttling, and a health/session Python 3.12 Lambda endpoint.
  - Read-only reference to the existing AWS SSM Parameter Store `SecureString` parameter for the Gemini API key (parameterized in Terraform, defaulting to `/schoolhouse-rock-prod/gemini-api-key`) so no duplicate secret is created or managed by this stack.
- Provision an invite-only AWS Cognito User Pool (email + password, no self-signup) and provide an admin CLI script to invite users.
- Provide a repeatable local deployment script to build and sync the frontend and package/deploy Lambda artifacts.
- Scaffold the React + Vite + Tailwind CSS + TypeScript mobile-first PWA shell with Coastal Field-Dex visual tokens, PWA manifest/icons, and an in-app email + password sign-in flow (including temporary password change on first login).

## Capabilities

### New Capabilities
- `aws-infrastructure`: Standalone Terraform-managed AWS serverless infrastructure, remote state bootstrap, private photo storage lifecycle, API gateway throttling, secrets parameter, and local deployment workflow.
- `user-auth`: Invite-only email-and-password authentication, first-login password setup, JWT-protected API access, and administrator user invitation tooling.
- `pwa-app-shell`: Mobile-first installable Progressive Web App shell with Coastal Field-Dex high-contrast theme, authenticated app navigation frame, and sign-in/sign-out screens.

### Modified Capabilities
<!-- None — greenfield project. -->

## Impact

- Creates `infra/` (Terraform bootstrap, main stack, modules/files, deploy script).
- Creates `scripts/` (admin Cognito invite CLI).
- Creates `backend/` (Python 3.12 project layout, shared auth/response utilities, initial `GET /me` session verification Lambda).
- Creates `frontend/` (React + Vite + Tailwind CSS + TypeScript PWA shell, Cognito auth client, Coastal Field-Dex theme tokens).
- Introduces external dependencies: Terraform CLI, AWS CLI/credentials (`us-east-1`), Python 3.12, Node.js 22+, and AWS services (Cognito, DynamoDB, S3, CloudFront, API Gateway HTTP API, Lambda, SSM Parameter Store).
