mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
      arn        = "arn:aws:iam::123456789012:root"
      user_id    = "123456789012"
    }
  }

  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock-cert-id"
      domain_validation_options = [
        {
          domain_name           = "wildlifedex.com"
          resource_record_name  = "_abc.wildlifedex.com."
          resource_record_type  = "CNAME"
          resource_record_value = "_xyz.acm-validations.aws."
        },
        {
          domain_name           = "www.wildlifedex.com"
          resource_record_name  = "_def.www.wildlifedex.com."
          resource_record_type  = "CNAME"
          resource_record_value = "_uvw.acm-validations.aws."
        },
      ]
    }
  }

  mock_resource "aws_acm_certificate_validation" {
    defaults = {
      certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock-cert-id"
    }
  }

  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name    = "d1234567890abc.cloudfront.net"
      hosted_zone_id = "Z2FDTNDATAQYW2"
    }
  }
}

run "default_cloudfront_mode" {
  command = plan

  assert {
    condition     = length(aws_acm_certificate.web) == 0
    error_message = "ACM certificate should not be created in default CloudFront mode."
  }

  assert {
    condition     = length(aws_route53_record.web_alias) == 0
    error_message = "Route 53 alias records should not be created in default CloudFront mode."
  }

  assert {
    condition     = length(aws_cloudfront_function.canonical_host) == 0
    error_message = "Canonical host redirect function should not be created in default CloudFront mode."
  }

  assert {
    condition     = length(aws_cloudfront_distribution.web.aliases) == 0
    error_message = "CloudFront aliases should be empty in default CloudFront mode."
  }

  assert {
    condition     = aws_cloudfront_distribution.web.viewer_certificate[0].cloudfront_default_certificate == true
    error_message = "CloudFront should use its default certificate when custom_domain_name is null."
  }

  assert {
    condition     = output.acm_certificate_arn == null
    error_message = "acm_certificate_arn output should be null in default CloudFront mode."
  }
}

run "automated_route53_custom_domain_mode" {
  command = plan

  variables {
    custom_domain_name = "wildlifedex.com"
    route53_zone_id    = "Z0123456789ABCDEF"
  }

  assert {
    condition     = length(aws_acm_certificate.web) == 1
    error_message = "ACM certificate should be created when custom_domain_name and route53_zone_id are set."
  }

  assert {
    condition     = aws_acm_certificate.web[0].domain_name == "wildlifedex.com" && contains(aws_acm_certificate.web[0].subject_alternative_names, "www.wildlifedex.com")
    error_message = "ACM certificate should cover both apex and www hostnames."
  }

  assert {
    condition     = length(aws_route53_record.web_alias) == 4 && alltrue([for r in aws_route53_record.web_alias : r.zone_id == "Z0123456789ABCDEF"])
    error_message = "Four Route 53 alias records (apex A/AAAA and www A/AAAA) should be created in the configured hosted zone."
  }

  assert {
    condition     = length(aws_route53_record.acm_validation) == 2 && alltrue([for r in aws_route53_record.acm_validation : r.zone_id == "Z0123456789ABCDEF"])
    error_message = "ACM validation records should be created in the configured hosted zone."
  }

  assert {
    condition     = length(aws_cloudfront_function.canonical_host) == 1
    error_message = "Canonical host CloudFront Function should be created for custom domain mode."
  }

  assert {
    condition     = contains(aws_cloudfront_distribution.web.aliases, "wildlifedex.com") && contains(aws_cloudfront_distribution.web.aliases, "www.wildlifedex.com")
    error_message = "CloudFront distribution aliases should include both apex and www hostnames."
  }

  assert {
    condition     = output.web_url == "https://wildlifedex.com"
    error_message = "web_url output should be https://wildlifedex.com."
  }
}

run "byo_acm_certificate_mode" {
  command = plan

  variables {
    custom_domain_name  = "wildlifedex.com"
    acm_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/byo-cert-id"
  }

  assert {
    condition     = length(aws_acm_certificate.web) == 0
    error_message = "ACM certificate should not be created in BYO certificate mode."
  }

  assert {
    condition     = length(aws_route53_record.web_alias) == 0
    error_message = "Route 53 alias records should not be created in BYO certificate mode."
  }

  assert {
    condition     = length(aws_cloudfront_function.canonical_host) == 1
    error_message = "Canonical host CloudFront Function should still redirect default CloudFront host in BYO mode."
  }

  assert {
    condition     = aws_cloudfront_distribution.web.aliases == toset(["wildlifedex.com"])
    error_message = "BYO mode should attach only the configured custom_domain_name alias."
  }

  assert {
    condition     = output.acm_certificate_arn == "arn:aws:acm:us-east-1:123456789012:certificate/byo-cert-id"
    error_message = "acm_certificate_arn output should reflect the BYO certificate ARN."
  }
}

run "reject_www_prefix_in_custom_domain" {
  command = plan

  variables {
    custom_domain_name = "www.wildlifedex.com"
    route53_zone_id    = "Z0123456789ABCDEF"
  }

  expect_failures = [
    var.custom_domain_name,
  ]
}

run "reject_scheme_in_custom_domain" {
  command = plan

  variables {
    custom_domain_name = "https://wildlifedex.com"
    route53_zone_id    = "Z0123456789ABCDEF"
  }

  expect_failures = [
    var.custom_domain_name,
  ]
}

run "reject_custom_domain_without_cert_or_zone" {
  command = plan

  variables {
    custom_domain_name = "wildlifedex.com"
  }

  expect_failures = [
    aws_cloudfront_distribution.web,
  ]
}

run "reject_both_route53_zone_and_byo_cert" {
  command = plan

  variables {
    custom_domain_name  = "wildlifedex.com"
    route53_zone_id     = "Z0123456789ABCDEF"
    acm_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/byo-cert-id"
  }

  expect_failures = [
    aws_cloudfront_distribution.web,
  ]
}

run "reject_route53_zone_without_custom_domain" {
  command = plan

  variables {
    route53_zone_id = "Z0123456789ABCDEF"
  }

  expect_failures = [
    aws_cloudfront_distribution.web,
  ]
}
