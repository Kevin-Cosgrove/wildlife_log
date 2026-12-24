# Proposal

## Why

Wildlife Dex currently serves from CloudFront's auto-generated alphanumeric `*.cloudfront.net` URL, which looks unprofessional and is hard to remember or share when installing the PWA on family devices. Automating custom domain provisioning with Route 53 and ACM gives the web app a real, canonical HTTPS website while keeping AWS account isolation and keyless GitHub Actions deployment intact.

## What Changes

- Add automated Route 53 DNS and `us-east-1` ACM TLS certificate provisioning in `infra/main/` when a dedicated `custom_domain_name` and `route53_zone_id` are configured, referencing the pre-existing Route 53 public hosted zone in read-only mode so `terraform destroy` never deletes the zone or breaks nameserver delegation.
- Provision a CloudFront viewer-request function that canonically 301-redirects both `www.<domain>` and the default `*.cloudfront.net` hostname to `https://<domain>` while preserving path and query strings.
- Attach both `<domain>` and `www.<domain>` aliases and `A`/`AAAA` Route 53 alias records to the CloudFront web distribution, keeping the existing optional `acm_certificate_arn` fallback and default `*.cloudfront.net` mode functional when Route 53 variables are unset.
- Keep the custom domain scoped to the web frontend only (API Gateway remains on its default HTTPS endpoint, with CORS automatically updated to `https://<domain>`).
- Extend `infra/bootstrap/` with an optional `route53_zone_id` variable that grants the `prod` GitHub Actions deploy role Route 53 record-management permissions strictly scoped to that single hosted zone ARN plus scoped ACM certificate lifecycle permissions.
- Forward `ROUTE53_ZONE_ID` from GitHub Actions repository variables in `.github/workflows/ci.yml` and `.github/workflows/deploy.yml`, and document the one-time domain registration, bootstrap update, and PWA cutover steps in `infra/README.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `aws-infrastructure`: Extend static SPA web hosting with automated Route 53 DNS/ACM certificate provisioning and canonical apex redirection (`www` and `*.cloudfront.net` -> apex), extend remote Terraform state bootstrap with optional zone-scoped Route 53 and ACM deploy-role permissions, and extend GitHub Actions CI/CD workflows to forward the Route 53 hosted zone configuration.

## Impact

- **Terraform (`infra/bootstrap/`, `infra/main/`)**: New optional `route53_zone_id` variable in both stacks, new Route 53/ACM/CloudFront Function resources in `infra/main/`, and zone-scoped IAM policy statements on `wildlife-dex-github-deploy-prod` in `infra/bootstrap/`.
- **CI/CD (`.github/workflows/ci.yml`, `.github/workflows/deploy.yml`)**: Forward optional `vars.ROUTE53_ZONE_ID` alongside `vars.CUSTOM_DOMAIN_NAME` and `vars.ACM_CERTIFICATE_ARN`.
- **Documentation (`infra/README.md`, `infra/main/terraform.tfvars.example`)**: Operator runbook for one-time Route 53 domain registration, bootstrap IAM update, GitHub variable configuration, and user PWA reinstall notice.
- **Runtime / Users**: No frontend or backend application code changes required; once enabled, existing users who installed the PWA from `*.cloudfront.net` will be redirected to the custom domain and will need to sign in once and re-add the app to their home screen on the new origin.
