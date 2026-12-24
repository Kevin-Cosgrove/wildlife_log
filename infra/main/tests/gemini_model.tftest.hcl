mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
      arn        = "arn:aws:iam::123456789012:root"
      user_id    = "123456789012"
    }
  }

  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name    = "d1234567890abc.cloudfront.net"
      hosted_zone_id = "Z2FDTNDATAQYW2"
    }
  }
}

run "default_gemini_model" {
  command = plan

  assert {
    condition     = aws_lambda_function.identify.environment[0].variables["GEMINI_MODEL"] == "gemini-3.8-flash"
    error_message = "identify Lambda should default GEMINI_MODEL to gemini-3.8-flash."
  }

  assert {
    condition     = aws_lambda_function.sightings.environment[0].variables["GEMINI_MODEL"] == "gemini-3.8-flash"
    error_message = "sightings Lambda should default GEMINI_MODEL to gemini-3.8-flash."
  }
}

run "custom_gemini_model_override" {
  command = plan

  variables {
    gemini_model = "gemini-3.5-flash-lite"
  }

  assert {
    condition     = aws_lambda_function.identify.environment[0].variables["GEMINI_MODEL"] == "gemini-3.5-flash-lite"
    error_message = "identify Lambda should receive the overridden GEMINI_MODEL value."
  }

  assert {
    condition     = aws_lambda_function.sightings.environment[0].variables["GEMINI_MODEL"] == "gemini-3.5-flash-lite"
    error_message = "sightings Lambda should receive the overridden GEMINI_MODEL value."
  }
}

run "reject_blank_gemini_model" {
  command = plan

  variables {
    gemini_model = "   "
  }

  expect_failures = [
    var.gemini_model,
  ]
}
