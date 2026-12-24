# Tasks

## 1. Bootstrap Zone-Scoped DNS and ACM IAM Permissions

- [x] 1.1 Add optional `route53_zone_id` variable (default `null`) with format validation (`^Z[A-Z0-9]+$`) to `infra/bootstrap/variables.tf` and attach a conditional `aws_iam_role_policy` (`${var.project_name}-github-deploy-dns`) to `aws_iam_role.github_deploy` in `infra/bootstrap/main.tf` granting Route 53 record management strictly on `arn:aws:route53:::hostedzone/${var.route53_zone_id}`, `route53:GetChange` on `arn:aws:route53:::change/*`, ACM certificate request/tagging, and tag-conditioned ACM certificate delete/untag (`aws:ResourceTag/Project = var.project_name`); verify with `terraform -chdir=infra/bootstrap fmt -check` and `terraform -chdir=infra/bootstrap init -backend=false && terraform -chdir=infra/bootstrap validate`.
- [x] 1.2 Document the `route53_zone_id` bootstrap variable and one-time Route 53 domain registration + bootstrap apply command in `infra/README.md`, verifying the documented variable name and command match `infra/bootstrap/variables.tf`.

## 2. Automated Route 53 DNS, ACM Certificate, and Canonical CloudFront Redirect

- [x] 2.1 Add optional `route53_zone_id` variable (default `null`, validated against `^Z[A-Z0-9]+$`) and add `custom_domain_name` format validation (rejecting schemes, paths, and leading `www.`) in `infra/main/variables.tf`, updating `infra/main/terraform.tfvars.example` to show the Route 53 custom domain settings; verify with `terraform -chdir=infra/main validate`.
- [x] 2.2 Create `infra/main/dns.tf` with read-only `data "aws_route53_zone" "web"` lookup (by `var.route53_zone_id`), `aws_acm_certificate.web` (`us-east-1`, apex + `www.<domain>`, DNS validation, `create_before_destroy = true`), `aws_route53_record.acm_validation` (`allow_overwrite = true`), `aws_acm_certificate_validation.web`, and apex + `www` `A`/`AAAA` Route 53 alias records targeting `aws_cloudfront_distribution.web`; verify with `terraform -chdir=infra/main fmt -check` and `terraform -chdir=infra/main validate`.
- [x] 2.3 Update `infra/main/main.tf`, `infra/main/frontend.tf`, and `infra/main/outputs.tf` to add `aws_cloudfront_function.canonical_host` (`cloudfront-js-2.0`, viewer-request 301 redirect from `www.<domain>` and `*.cloudfront.net` to `https://<domain>` preserving path and query strings), compute effective aliases and ACM certificate ARN (preserving BYO `acm_certificate_arn` and default CloudFront fallbacks), add a CloudFront lifecycle `precondition` rejecting invalid `custom_domain_name` / `route53_zone_id` / `acm_certificate_arn` combinations, and export `acm_certificate_arn` output when active; verify with `terraform -chdir=infra/main init -backend=false && terraform -chdir=infra/main validate` and check the CloudFront Function JS logic handles empty, single-value, and multi-value query strings.

## 3. GitHub Actions CI/CD Plumbing and Operator Runbook

- [x] 3.1 Update `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` to forward optional `ROUTE53_ZONE_ID` from `${{ vars.ROUTE53_ZONE_ID }}` to Terraform (`-var="route53_zone_id=${ROUTE53_ZONE_ID}"`) alongside `CUSTOM_DOMAIN_NAME` and `ACM_CERTIFICATE_ARN`; verify both workflow YAML files parse cleanly and reference identical variable names.
- [x] 3.2 Update `infra/README.md` with the end-to-end custom domain setup section (register domain in Route 53 Console, apply `infra/bootstrap` with `route53_zone_id`, configure `CUSTOM_DOMAIN_NAME` and `ROUTE53_ZONE_ID` GitHub repository variables, deploy, and note that existing `*.cloudfront.net` PWA users should sign in once and re-add from the new domain); verify every variable, file path, and CLI command matches the repository.

## 4. Integration Validation

- [x] 4.1 Run `terraform fmt -recursive -check infra/` and offline `terraform validate` on both `infra/bootstrap` and `infra/main`, plus `terraform test` (or `terraform validate` / syntax checks covering default mode, Route 53 mode, BYO cert mode, and invalid variable rejection) to confirm all Terraform configurations and guardrails pass cleanly.
