variable "project_name" {
  description = "Short slug used to prefix all Wildlife Dex AWS resources."
  type        = string
  default     = "wildlife-dex"
}

variable "environment" {
  description = "Deployment environment name (e.g., prod, dev)."
  type        = string
  default     = "prod"
}

variable "aws_region" {
  description = "AWS region for all application resources."
  type        = string
  default     = "us-east-1"
}

variable "gemini_api_key_ssm_parameter_name" {
  description = "Existing SSM Parameter Store SecureString name holding the Gemini API key (read-only reference)."
  type        = string
  default     = "/schoolhouse-rock-prod/gemini-api-key"
}

variable "gemini_model" {
  description = "Gemini Developer API model ID used for wildlife identification, manual validation, and grounded species enrichment."
  type        = string
  default     = "gemini-3.8-flash"

  validation {
    condition     = length(trimspace(var.gemini_model)) > 0
    error_message = "gemini_model must be a non-empty Gemini model identifier (for example gemini-3.8-flash)."
  }
}

variable "custom_domain_name" {
  description = "Optional apex custom domain name for CloudFront (e.g., wildlifedex.com). Leave null to use the default CloudFront HTTPS domain."
  type        = string
  default     = null

  validation {
    condition = var.custom_domain_name == null ? true : (
      !startswith(lower(var.custom_domain_name), "www.") &&
      !strcontains(var.custom_domain_name, "://") &&
      !strcontains(var.custom_domain_name, "/") &&
      can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", lower(var.custom_domain_name)))
    )
    error_message = "custom_domain_name must be a bare apex domain name without scheme, path, or leading 'www.' (for example wildlifedex.com)."
  }
}

variable "route53_zone_id" {
  description = "Optional pre-existing Route 53 Public Hosted Zone ID for custom_domain_name. When set with custom_domain_name, Terraform automates ACM TLS certificate issuance, DNS validation, and apex/www Route 53 alias records."
  type        = string
  default     = null

  validation {
    condition     = var.route53_zone_id == null || can(regex("^Z[A-Z0-9]+$", var.route53_zone_id))
    error_message = "route53_zone_id must be a valid Route 53 hosted zone ID starting with 'Z' followed by uppercase alphanumeric characters (for example Z0123456789ABCDEF)."
  }
}

variable "acm_certificate_arn" {
  description = "Optional pre-existing ACM certificate ARN in us-east-1 for bring-your-own-certificate mode when custom_domain_name is set without route53_zone_id."
  type        = string
  default     = null
}

variable "extra_cors_origins" {
  description = "Optional extra origins allowed by S3 upload CORS and API Gateway CORS (e.g., http://localhost:5173 for local dev)."
  type        = list(string)
  default     = []
}

variable "enable_pitr" {
  description = "Enable DynamoDB point-in-time recovery on application tables."
  type        = bool
  default     = false
}

variable "api_throttling_burst_limit" {
  description = "API Gateway HTTP API burst throttling limit."
  type        = number
  default     = 20
}

variable "api_throttling_rate_limit" {
  description = "API Gateway HTTP API steady-state requests per second limit."
  type        = number
  default     = 10
}

variable "backend_zip_path" {
  description = "Path to the packaged Python Lambda deployment zip relative to infra/main."
  type        = string
  default     = "../../backend/dist/backend.zip"
}
