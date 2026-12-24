variable "project_name" {
  description = "Short slug used to prefix AWS resource names."
  type        = string
  default     = "wildlife-dex"
}

variable "aws_region" {
  description = "AWS region for the Terraform remote state bucket."
  type        = string
  default     = "us-east-1"
}

variable "state_bucket_name" {
  description = "Optional explicit S3 bucket name for Terraform state. Defaults to <project_name>-tfstate-<account_id>-<region>."
  type        = string
  default     = null
}

variable "github_repo" {
  description = "GitHub repository in owner/repo format authorized to assume OIDC roles."
  type        = string
  default     = "Kevin-Cosgrove/wildlife_log"
}

variable "github_environment" {
  description = "GitHub Actions environment name authorized to assume the production deployment role."
  type        = string
  default     = "prod"
}

variable "create_oidc_provider" {
  description = "Create the account-level GitHub Actions OIDC identity provider. Leave false if already provisioned in the AWS account."
  type        = bool
  default     = false
}

variable "route53_zone_id" {
  description = "Optional Route 53 Public Hosted Zone ID dedicated to Wildlife Dex. When set, grants the prod GitHub Actions deploy role zone-scoped DNS record management and project-scoped ACM certificate lifecycle permissions."
  type        = string
  default     = null

  validation {
    condition     = var.route53_zone_id == null || can(regex("^Z[A-Z0-9]+$", var.route53_zone_id))
    error_message = "route53_zone_id must be a valid Route 53 hosted zone ID starting with 'Z' followed by uppercase alphanumeric characters (for example Z0123456789ABCDEF)."
  }
}
