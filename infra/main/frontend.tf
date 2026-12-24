resource "aws_s3_bucket" "web" {
  bucket = "${local.name_prefix}-web-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket = aws_s3_bucket.web.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${local.name_prefix}-web-oac"
  description                       = "OAC for ${local.name_prefix} SPA static bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "canonical_host" {
  count = local.canonical_domain_name != null ? 1 : 0

  name    = "${local.name_prefix}-canonical-host"
  runtime = "cloudfront-js-2.0"
  comment = "Redirect www and default CloudFront hosts to https://${local.canonical_domain_name}"
  publish = true

  code = <<-EOF
    function serializeQuerystring(querystring) {
      if (!querystring) {
        return '';
      }
      var parts = [];
      for (var key in querystring) {
        var entry = querystring[key];
        if (!entry) {
          continue;
        }
        if (entry.multiValue && entry.multiValue.length > 0) {
          for (var i = 0; i < entry.multiValue.length; i++) {
            var mv = entry.multiValue[i].value;
            parts.push(mv === '' ? key : key + '=' + mv);
          }
        } else if (entry.value !== undefined) {
          parts.push(entry.value === '' ? key : key + '=' + entry.value);
        }
      }
      return parts.length > 0 ? '?' + parts.join('&') : '';
    }

    function handler(event) {
      var request = event.request;
      var hostHeader = request.headers && request.headers.host;
      var host = hostHeader && hostHeader.value ? hostHeader.value.toLowerCase() : '';
      var canonicalHost = '${local.canonical_domain_name}';

      if (host !== canonicalHost) {
        var qs = serializeQuerystring(request.querystring);
        return {
          statusCode: 301,
          statusDescription: 'Moved Permanently',
          headers: {
            location: {
              value: 'https://' + canonicalHost + request.uri + qs
            }
          }
        };
      }

      return request;
    }
  EOF
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  price_class         = "PriceClass_100"
  comment             = "${local.name_prefix} Coastal Field-Dex PWA"
  aliases             = local.cloudfront_aliases

  origin {
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_id                = "s3-web-origin"
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-web-origin"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true

    # AWS Managed CachingOptimized policy
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"

    dynamic "function_association" {
      for_each = local.canonical_domain_name != null ? [1] : []

      content {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.canonical_host[0].arn
      }
    }
  }

  # SPA deep-link fallback so client-side routes resolve cleanly
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = local.canonical_domain_name == null
    acm_certificate_arn            = local.canonical_domain_name != null ? local.effective_acm_certificate_arn : null
    ssl_support_method             = local.canonical_domain_name != null ? "sni-only" : null
    minimum_protocol_version       = local.canonical_domain_name != null ? "TLSv1.2_2021" : "TLSv1"
  }

  lifecycle {
    precondition {
      condition     = var.custom_domain_name == null || (var.route53_zone_id != null) != (var.acm_certificate_arn != null)
      error_message = "When custom_domain_name is set, provide exactly one of route53_zone_id (automated Route 53 + ACM) or acm_certificate_arn (bring-your-own ACM certificate)."
    }

    precondition {
      condition     = var.route53_zone_id == null || var.custom_domain_name != null
      error_message = "route53_zone_id requires custom_domain_name to be set."
    }

    precondition {
      condition     = var.acm_certificate_arn == null || var.custom_domain_name != null
      error_message = "acm_certificate_arn requires custom_domain_name to be set."
    }
  }
}

resource "aws_s3_bucket_policy" "web_cloudfront_read" {
  bucket = aws_s3_bucket.web.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AllowCloudFrontServicePrincipalReadOnly"
        Effect = "Allow"
        Principal = {
          Service = "cloudfront.amazonaws.com"
        }
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.web.arn}/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.web.arn
          }
        }
      }
    ]
  })
}
