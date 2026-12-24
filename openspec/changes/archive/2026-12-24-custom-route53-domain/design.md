# Design

## Context

See [proposal.md](./proposal.md) for motivation and scope.

Wildlife Dex is already deployed as an isolated serverless stack in `us-east-1` (`infra/bootstrap/` for Terraform remote state + GitHub Actions OIDC IAM roles, `infra/main/` for S3/CloudFront/API Gateway/Lambda/DynamoDB/Cognito). Because the entire stack runs in `us-east-1`, ACM certificates provisioned in the default AWS provider region are natively eligible for CloudFront without needing a secondary aliased provider.

`infra/main/` already contains partial custom-domain plumbing:
- `var.custom_domain_name` and `var.acm_certificate_arn` in `infra/main/variables.tf`.
- `local.web_origin` in `infra/main/main.tf`, which feeds CORS on both API Gateway (`api.tf`) and the private photo bucket (`storage.tf`), plus `output "web_url"`.
- `aliases` and `viewer_certificate` on `aws_cloudfront_distribution.web` in `infra/main/frontend.tf`.
- GitHub Actions (`ci.yml` and `deploy.yml`) already forward `vars.CUSTOM_DOMAIN_NAME` and `vars.ACM_CERTIFICATE_ARN`.

The AWS account is shared with other applications (such as `/schoolhouse-rock-prod/gemini-api-key`), so `infra/bootstrap/main.tf` strictly scopes `wildlife-dex-github-deploy-prod` permissions to Wildlife Dex resources and currently grants only read-only ACM access (`acm:DescribeCertificate`, `acm:ListCertificates`) and no Route 53 permissions.

## Goals / Non-Goals

**Goals:**
- Fully automate `us-east-1` ACM certificate issuance, Route 53 DNS validation, apex + `www` `A`/`AAAA` alias records, and CloudFront canonical redirection for a dedicated Route 53 root domain.
- Preserve AWS account isolation by scoping deploy-role Route 53 write permissions to a single hosted zone ARN and scoping destructive ACM operations by project tag.
- Keep `infra/main` safe to destroy (`terraform destroy`) without removing the Route 53 hosted zone or breaking registrar nameserver delegation.
- Keep default `*.cloudfront.net` operation (when `custom_domain_name` is unset) and optional BYO `acm_certificate_arn` operation functional.

**Non-Goals:**
- Domain registration in Terraform (`aws_route53domains_registered_domain` stores personal registrar contact details in state and does not destroy cleanly; registration remains a one-time AWS Console step).
- Custom API Gateway domain (`api.<domain>`): the custom domain applies to the web frontend only; API Gateway stays on its default `*.execute-api.us-east-1.amazonaws.com` HTTPS endpoint.
- Cognito custom invite email templates or Cognito hosted UI domains.
- Frontend or backend application code changes (all runtime URLs already derive from Terraform outputs and CORS).

## Decisions

### 1. Reference the Route 53 Public Hosted Zone Read-Only (`data "aws_route53_zone"`)
- **Decision**: Look up the dedicated hosted zone via `data "aws_route53_zone" "web"` using `zone_id = var.route53_zone_id` when `var.custom_domain_name != null && var.route53_zone_id != null`.
- **Rationale**: Registering a new domain in Route 53 Domains automatically creates a Public Hosted Zone pre-wired to the registrar's nameservers. Treating that zone as an external read-only dependency (mirroring the stack's read-only SSM parameter and OIDC provider pattern) ensures `terraform destroy` cleans up Wildlife Dex records without deleting the zone or stranding NS delegation.
- **Alternatives considered**:
  - Creating `aws_route53_zone` in Terraform — rejected because AWS already creates the zone during Route 53 domain registration, requiring manual import or NS re-delegation, and risking zone deletion on teardown.

### 2. Automate ACM TLS Certificate + DNS Validation in `infra/main/dns.tf`
- **Decision**: Add `infra/main/dns.tf` containing conditional resources enabled when `local.manage_route53_dns` (`var.custom_domain_name != null && var.route53_zone_id != null`):
  - `aws_acm_certificate.web` with `domain_name = var.custom_domain_name`, `subject_alternative_names = ["www.${var.custom_domain_name}"]`, `validation_method = "DNS"`, and `lifecycle { create_before_destroy = true }`.
  - `aws_route53_record.acm_validation` iterating `domain_validation_options` with `allow_overwrite = true` and `ttl = 60`.
  - `aws_acm_certificate_validation.web` waiting for certificate issuance before CloudFront attaches the certificate.
  - `aws_route53_record` `A` and `AAAA` alias records for both the apex (`var.custom_domain_name`) and `www.${var.custom_domain_name}` targeting `aws_cloudfront_distribution.web.domain_name` / `hosted_zone_id` with `evaluate_target_health = false`.
- **Rationale**: Eliminates manual ACM console steps and manual ARN rotation while staying in `us-east-1`. Setting `allow_overwrite = true` handles shared or re-created validation records cleanly.
- **Fallback & Validation**:
  - Compute `local.effective_acm_certificate_arn` as `aws_acm_certificate_validation.web[0].certificate_arn` when `local.manage_route53_dns` is true, else `var.acm_certificate_arn`.
  - Compute CloudFront `aliases` as `[var.custom_domain_name, "www.${var.custom_domain_name}"]` when `local.manage_route53_dns` is true, `[var.custom_domain_name]` when BYO `acm_certificate_arn` is used, and `[]` when no custom domain is configured.
  - Add variable validation on `custom_domain_name` (reject `http://`, `https://`, trailing slashes, and leading `www.`) and a lifecycle `precondition` on `aws_cloudfront_distribution.web` ensuring that whenever `custom_domain_name != null`, exactly one certificate source is provided (`route53_zone_id != null` or `acm_certificate_arn != null`, not neither and not ambiguous both).
- **Alternatives considered**:
  - Requiring manual ACM cert creation outside Terraform — rejected because Route 53 makes DNS validation 100% deterministic and hands-off in Terraform.

### 3. Canonical Host Redirect via CloudFront Function (`cloudfront-js-2.0`)
- **Decision**: Provision `aws_cloudfront_function.canonical_host` (when `var.custom_domain_name != null`) attached to `default_cache_behavior` on `viewer-request`. Any request whose `Host` header does not equal `var.custom_domain_name` (matching both `www.<domain>` and `<distribution>.cloudfront.net`) returns an HTTP `301 Moved Permanently` response redirecting to `https://<custom_domain_name><uri><querystring>`, reconstructing multi-value and single-value query parameters faithfully.
- **Rationale**: Handles both `www` canonicalization and seamless forwarding from old `*.cloudfront.net` links in a single sub-millisecond edge function with 2M free invocations/month, avoiding a second CloudFront distribution or S3 redirect website bucket.
- **Alternatives considered**:
  - Separate S3 static website redirect bucket + second CloudFront distribution for `www` — rejected as unnecessary infrastructure and cost for a static redirect, and would not redirect `*.cloudfront.net` links.
  - Lambda@Edge — rejected due to higher latency, cost, and slow replicated-function teardown.

### 4. Zone-Scoped Route 53 & Tag-Scoped ACM Permissions in `infra/bootstrap/`
- **Decision**: Add optional `variable "route53_zone_id"` (default `null`) to `infra/bootstrap/variables.tf`. When non-null, attach an additional `aws_iam_role_policy` (`${var.project_name}-github-deploy-dns`) to `aws_iam_role.github_deploy` granting:
  - `route53:GetHostedZone`, `route53:ListResourceRecordSets`, `route53:ChangeResourceRecordSets`, `route53:ListTagsForResource` strictly on `arn:aws:route53:::hostedzone/${var.route53_zone_id}`.
  - `route53:GetChange` strictly on `arn:aws:route53:::change/*` (required by Terraform to poll record propagation).
  - `acm:RequestCertificate`, `acm:AddTagsToCertificate`, `acm:ListTagsForCertificate` on `*` (ACM certificate ARNs are generated at creation time).
  - `acm:DeleteCertificate`, `acm:RemoveTagsFromCertificate` on `*` guarded by `Condition: { StringEquals: { "aws:ResourceTag/Project": var.project_name } }`.
- **Rationale**: Maintains strict blast-radius isolation from other applications in the AWS account. `github_plan` already attaches AWS managed `ReadOnlyAccess` and needs no changes. `cloudfront:*` is already granted to `github_deploy`, covering CloudFront Functions.
- **Alternatives considered**:
  - Broad `route53:*` or unscoped `acm:*` on `*` — rejected because it violates the stack's multi-app account isolation requirement.

### 5. CI/CD Variable Forwarding
- **Decision**: Update `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` to read `vars.ROUTE53_ZONE_ID` and pass `-var="route53_zone_id=${ROUTE53_ZONE_ID}"` whenever non-empty, matching `CUSTOM_DOMAIN_NAME` and `ACM_CERTIFICATE_ARN`.
- **Rationale**: Keeps account-specific hosted zone IDs out of git, keeps PR `terraform plan` accurate against `prod`, and requires zero changes to `scripts/deploy.sh` (which already loads `infra/main/terraform.tfvars`).

## Risks / Trade-offs

- **Existing PWA users on `*.cloudfront.net` origin** → Browser `localStorage` (Cognito tokens) and installed PWAs are origin-scoped. When `custom_domain_name` is enabled, API Gateway and S3 CORS switch to `https://<domain>`, and CloudFront 301-redirects `*.cloudfront.net` to `https://<domain>`. Mitigation: Document in `infra/README.md` that existing users should open `https://<domain>`, sign in once, and re-add the app to their home screen.
- **First-time ACM DNS validation wait during `terraform apply`** → Initial certificate issuance typically takes 1–5 minutes while ACM polls the Route 53 validation CNAMEs. Mitigation: `aws_acm_certificate_validation` handles polling natively inside `terraform apply`, well within GitHub Actions job timeouts; subsequent deploys are instant.
- **Certificate replacement order on CloudFront** → Replacing a certificate attached to CloudFront fails if Terraform attempts to delete the old certificate first. Mitigation: Set `lifecycle { create_before_destroy = true }` on `aws_acm_certificate.web`.
- **Variable misconfiguration** → Setting `custom_domain_name` without `route53_zone_id` or `acm_certificate_arn`, or setting both, or including `www.`/`https://` would produce broken CloudFront configs. Mitigation: Enforce Terraform variable `validation` rules and a `precondition` on `aws_cloudfront_distribution.web`.

## Migration Plan

1. **One-time domain purchase**: Register the dedicated domain in AWS Console → Route 53 → Registered domains; copy the auto-created Public Hosted Zone ID (`Z...`).
2. **One-time bootstrap IAM update (local)**: Run `terraform apply -var="route53_zone_id=<ZONE_ID>"` in `infra/bootstrap/` using operator AWS credentials so `wildlife-dex-github-deploy-prod` receives zone-scoped DNS and ACM permissions.
3. **Configure GitHub Repository Variables**: Set `CUSTOM_DOMAIN_NAME` (e.g., `wildlifedex.com`) and `ROUTE53_ZONE_ID` (`Z...`) under Repository Settings → Secrets and variables → Actions → Variables (and optionally in local `infra/main/terraform.tfvars`).
4. **Deploy**: Push to `main` (or trigger `Deploy Prod` via `workflow_dispatch`, or run `./scripts/deploy.sh prod`). Terraform provisions and validates the ACM certificate, configures CloudFront aliases + canonical redirect, creates `A`/`AAAA` alias records, and updates CORS.
5. **Verify**: Confirm `https://<domain>` loads the PWA with a valid TLS certificate, `https://www.<domain>/map` and `https://<id>.cloudfront.net/map` return HTTP 301 to `https://<domain>/map`, and sign-in + API calls + photo uploads succeed without CORS errors.
6. **Rollback**: Remove `CUSTOM_DOMAIN_NAME` and `ROUTE53_ZONE_ID` from GitHub Repository Variables (and `terraform.tfvars`) and re-run deploy to cleanly revert to the default `*.cloudfront.net` URL while leaving the Route 53 hosted zone untouched.
