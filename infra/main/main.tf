terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }

  backend "s3" {}
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project_name
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  name_prefix = "${var.project_name}-${var.environment}"
  account_id  = data.aws_caller_identity.current.account_id

  # Read-only ARN reference to the pre-existing Gemini API key SSM parameter.
  # Terraform never creates, reads, modifies, or destroys this parameter.
  gemini_ssm_param_trimmed         = trimprefix(var.gemini_api_key_ssm_parameter_name, "/")
  gemini_api_key_ssm_parameter_arn = "arn:aws:ssm:${var.aws_region}:${local.account_id}:parameter/${local.gemini_ssm_param_trimmed}"

  web_origin = var.custom_domain_name != null ? "https://${var.custom_domain_name}" : "https://${aws_cloudfront_distribution.web.domain_name}"

  cors_allowed_origins = distinct(concat([local.web_origin], var.extra_cors_origins))
}
