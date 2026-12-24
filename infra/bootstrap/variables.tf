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
