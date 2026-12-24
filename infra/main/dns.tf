# ---------------------------------------------------------------------------
# Automated Route 53 DNS and us-east-1 ACM TLS certificate (optional)
# Enabled when both custom_domain_name and route53_zone_id are configured.
# The Route 53 public hosted zone is referenced read-only so terraform destroy
# never removes the hosted zone or breaks registrar nameserver delegation.
# ---------------------------------------------------------------------------

data "aws_route53_zone" "web" {
  count = local.manage_route53_dns ? 1 : 0

  zone_id      = var.route53_zone_id
  private_zone = false
}

resource "aws_acm_certificate" "web" {
  count = local.manage_route53_dns ? 1 : 0

  domain_name               = local.canonical_domain_name
  subject_alternative_names = ["www.${local.canonical_domain_name}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  acm_validation_domains = local.manage_route53_dns ? toset([
    local.canonical_domain_name,
    "www.${local.canonical_domain_name}",
  ]) : toset([])

  acm_validation_options_by_domain = local.manage_route53_dns ? {
    for dvo in aws_acm_certificate.web[0].domain_validation_options : dvo.domain_name => dvo
  } : {}
}

resource "aws_route53_record" "acm_validation" {
  for_each = local.acm_validation_domains

  allow_overwrite = true
  name            = local.acm_validation_options_by_domain[each.key].resource_record_name
  records         = [local.acm_validation_options_by_domain[each.key].resource_record_value]
  ttl             = 60
  type            = local.acm_validation_options_by_domain[each.key].resource_record_type
  zone_id         = data.aws_route53_zone.web[0].zone_id
}

resource "aws_acm_certificate_validation" "web" {
  count = local.manage_route53_dns ? 1 : 0

  certificate_arn         = aws_acm_certificate.web[0].arn
  validation_record_fqdns = [for record in aws_route53_record.acm_validation : record.fqdn]
}

locals {
  route53_web_alias_records = local.manage_route53_dns ? {
    apex_a    = { name = local.canonical_domain_name, type = "A" }
    apex_aaaa = { name = local.canonical_domain_name, type = "AAAA" }
    www_a     = { name = "www.${local.canonical_domain_name}", type = "A" }
    www_aaaa  = { name = "www.${local.canonical_domain_name}", type = "AAAA" }
  } : {}
}

resource "aws_route53_record" "web_alias" {
  for_each = local.route53_web_alias_records

  zone_id = data.aws_route53_zone.web[0].zone_id
  name    = each.value.name
  type    = each.value.type

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}
