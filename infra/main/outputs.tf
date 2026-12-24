output "aws_region" {
  description = "AWS region of the deployment."
  value       = var.aws_region
}

output "api_endpoint" {
  description = "Base HTTPS URL of the API Gateway HTTP API."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "web_bucket_name" {
  description = "S3 bucket storing static frontend PWA assets."
  value       = aws_s3_bucket.web.id
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID for cache invalidation."
  value       = aws_cloudfront_distribution.web.id
}

output "cloudfront_domain_name" {
  description = "Default CloudFront HTTPS domain name."
  value       = aws_cloudfront_distribution.web.domain_name
}

output "web_url" {
  description = "Primary HTTPS URL for the Wildlife Dex PWA."
  value       = local.web_origin
}

output "acm_certificate_arn" {
  description = "Active ACM certificate ARN attached to CloudFront, or null when using the default CloudFront certificate."
  value       = local.canonical_domain_name != null ? local.effective_acm_certificate_arn : null
}

output "photos_bucket_name" {
  description = "Private S3 bucket storing wildlife sighting photos."
  value       = aws_s3_bucket.photos.id
}

output "cognito_user_pool_id" {
  description = "Cognito User Pool ID."
  value       = aws_cognito_user_pool.main.id
}

output "cognito_user_pool_client_id" {
  description = "Cognito App Client ID for the React PWA."
  value       = aws_cognito_user_pool_client.web.id
}

output "gemini_api_key_ssm_parameter_name" {
  description = "Configured read-only SSM parameter name for the Gemini API key."
  value       = var.gemini_api_key_ssm_parameter_name
}

output "gemini_api_key_ssm_parameter_arn" {
  description = "Constructed read-only SSM parameter ARN for IAM policies."
  value       = local.gemini_api_key_ssm_parameter_arn
}

output "dynamodb_tables" {
  description = "Names of all provisioned DynamoDB tables."
  value = {
    regions        = aws_dynamodb_table.regions.name
    species        = aws_dynamodb_table.species.name
    region_species = aws_dynamodb_table.region_species.name
    user_unlocks   = aws_dynamodb_table.user_unlocks.name
    user_sightings = aws_dynamodb_table.user_sightings.name
  }
}
