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

variable "custom_domain_name" {
  description = "Optional custom domain name for CloudFront (e.g., dex.example.com). Leave null to use the default CloudFront HTTPS domain."
  type        = string
  default     = null
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN in us-east-1 required when custom_domain_name is set."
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
