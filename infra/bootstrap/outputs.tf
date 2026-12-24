output "state_bucket_name" {
  description = "Name of the S3 bucket created for Terraform remote state."
  value       = aws_s3_bucket.tfstate.id
}

output "state_bucket_arn" {
  description = "ARN of the S3 bucket created for Terraform remote state."
  value       = aws_s3_bucket.tfstate.arn
}

output "backend_hcl_snippet" {
  description = "Copy into infra/main/backend.hcl before running terraform init in infra/main."
  value       = <<-EOT
    bucket       = "${aws_s3_bucket.tfstate.id}"
    key          = "${var.project_name}/prod/terraform.tfstate"
    region       = "${var.aws_region}"
    encrypt      = true
    use_lockfile = true
  EOT
}

output "github_plan_role_arn" {
  description = "IAM role ARN assumed by GitHub Actions CI for read-only pull-request Terraform plans."
  value       = aws_iam_role.github_plan.arn
}

output "github_deploy_role_arn" {
  description = "IAM role ARN assumed by GitHub Actions in the prod environment for full-stack deployments."
  value       = aws_iam_role.github_deploy.arn
}
