resource "aws_apigatewayv2_api" "http" {
  name          = "${local.name_prefix}-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = local.cors_allowed_origins
    allow_methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    allow_headers = ["authorization", "content-type"]
    max_age       = 3600
  }
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.http.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "${local.name_prefix}-cognito-jwt"

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.web.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
  }
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = var.api_throttling_burst_limit
    throttling_rate_limit  = var.api_throttling_rate_limit
  }
}

resource "aws_iam_role" "lambda_me" {
  name = "${local.name_prefix}-lambda-me-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_me_logs" {
  role       = aws_iam_role.lambda_me.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "lambda_me" {
  name              = "/aws/lambda/${local.name_prefix}-me"
  retention_in_days = 14
}

resource "aws_lambda_function" "me" {
  function_name    = "${local.name_prefix}-me"
  role             = aws_iam_role.lambda_me.arn
  runtime          = "python3.12"
  handler          = "handlers.me.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 128
  timeout          = 10

  environment {
    variables = {
      ENVIRONMENT = var.environment
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_me,
    aws_iam_role_policy_attachment.lambda_me_logs,
  ]
}

resource "aws_apigatewayv2_integration" "me" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.me.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_me" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /me"
  target             = "integrations/${aws_apigatewayv2_integration.me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_me" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.me.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# GET /regions
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_regions" {
  name = "${local.name_prefix}-lambda-regions-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_regions_logs" {
  role       = aws_iam_role.lambda_regions.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_regions_read" {
  name = "${local.name_prefix}-lambda-regions-read"
  role = aws_iam_role.lambda_regions.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadActiveRegions"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = [aws_dynamodb_table.regions.arn]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_regions" {
  name              = "/aws/lambda/${local.name_prefix}-regions"
  retention_in_days = 14
}

resource "aws_lambda_function" "regions" {
  function_name    = "${local.name_prefix}-regions"
  role             = aws_iam_role.lambda_regions.arn
  runtime          = "python3.12"
  handler          = "handlers.regions.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 128
  timeout          = 10

  environment {
    variables = {
      ENVIRONMENT   = var.environment
      REGIONS_TABLE = aws_dynamodb_table.regions.name
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_regions,
    aws_iam_role_policy_attachment.lambda_regions_logs,
    aws_iam_role_policy.lambda_regions_read,
  ]
}

resource "aws_apigatewayv2_integration" "regions" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.regions.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_regions" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /regions"
  target             = "integrations/${aws_apigatewayv2_integration.regions.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_regions" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.regions.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# GET /regions/{region_id}/dex
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_dex" {
  name = "${local.name_prefix}-lambda-dex-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_dex_logs" {
  role       = aws_iam_role.lambda_dex.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_dex_read" {
  name = "${local.name_prefix}-lambda-dex-read"
  role = aws_iam_role.lambda_dex.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadRegionMetadata"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.regions.arn]
      },
      {
        Sid    = "QueryRegionalSpeciesAndUserUnlocks"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          aws_dynamodb_table.region_species.arn,
          "${aws_dynamodb_table.region_species.arn}/index/by-dex-number",
          aws_dynamodb_table.user_unlocks.arn,
        ]
      },
      {
        Sid      = "PresignTrophyPhotos"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/*"]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_dex" {
  name              = "/aws/lambda/${local.name_prefix}-dex"
  retention_in_days = 14
}

resource "aws_lambda_function" "dex" {
  function_name    = "${local.name_prefix}-dex"
  role             = aws_iam_role.lambda_dex.arn
  runtime          = "python3.12"
  handler          = "handlers.dex.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 256
  timeout          = 10

  environment {
    variables = {
      ENVIRONMENT          = var.environment
      REGIONS_TABLE        = aws_dynamodb_table.regions.name
      REGION_SPECIES_TABLE = aws_dynamodb_table.region_species.name
      USER_UNLOCKS_TABLE   = aws_dynamodb_table.user_unlocks.name
      PHOTOS_BUCKET        = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_dex,
    aws_iam_role_policy_attachment.lambda_dex_logs,
    aws_iam_role_policy.lambda_dex_read,
  ]
}

resource "aws_apigatewayv2_integration" "dex" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.dex.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_region_dex" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /regions/{region_id}/dex"
  target             = "integrations/${aws_apigatewayv2_integration.dex.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_dex" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.dex.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# POST /uploads/presign
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_uploads" {
  name = "${local.name_prefix}-lambda-uploads-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_uploads_logs" {
  role       = aws_iam_role.lambda_uploads.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_uploads_s3" {
  name = "${local.name_prefix}-lambda-uploads-s3"
  role = aws_iam_role.lambda_uploads.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "PresignTmpPhotoUploads"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/tmp/*"]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_uploads" {
  name              = "/aws/lambda/${local.name_prefix}-uploads"
  retention_in_days = 14
}

resource "aws_lambda_function" "uploads" {
  function_name    = "${local.name_prefix}-uploads"
  role             = aws_iam_role.lambda_uploads.arn
  runtime          = "python3.12"
  handler          = "handlers.uploads.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 512
  timeout          = 30

  environment {
    variables = {
      ENVIRONMENT   = var.environment
      PHOTOS_BUCKET = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_uploads,
    aws_iam_role_policy_attachment.lambda_uploads_logs,
    aws_iam_role_policy.lambda_uploads_s3,
  ]
}

resource "aws_apigatewayv2_integration" "uploads" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.uploads.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "post_uploads_presign" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "POST /uploads/presign"
  target             = "integrations/${aws_apigatewayv2_integration.uploads.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_uploads" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.uploads.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# POST /regions/{region_id}/identify
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_identify" {
  name = "${local.name_prefix}-lambda-identify-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_identify_logs" {
  role       = aws_iam_role.lambda_identify.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_identify_access" {
  name = "${local.name_prefix}-lambda-identify-access"
  role = aws_iam_role.lambda_identify.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadGeminiApiKeyFromSSM"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = [local.gemini_api_key_ssm_parameter_arn]
      },
      {
        Sid      = "ReadTmpUploadedPhotos"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/tmp/*"]
      },
      {
        Sid      = "ReadRegionMetadata"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.regions.arn]
      },
      {
        Sid      = "CrossReferenceRegionSpecies"
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem", "dynamodb:Query"]
        Resource = [aws_dynamodb_table.region_species.arn]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_identify" {
  name              = "/aws/lambda/${local.name_prefix}-identify"
  retention_in_days = 14
}

resource "aws_lambda_function" "identify" {
  function_name    = "${local.name_prefix}-identify"
  role             = aws_iam_role.lambda_identify.arn
  runtime          = "python3.12"
  handler          = "handlers.identify.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 512
  timeout          = 30

  environment {
    variables = {
      ENVIRONMENT              = var.environment
      GEMINI_API_KEY_SSM_PARAM = var.gemini_api_key_ssm_parameter_name
      GEMINI_MODEL             = var.gemini_model
      REGIONS_TABLE            = aws_dynamodb_table.regions.name
      REGION_SPECIES_TABLE     = aws_dynamodb_table.region_species.name
      PHOTOS_BUCKET            = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_identify,
    aws_iam_role_policy_attachment.lambda_identify_logs,
    aws_iam_role_policy.lambda_identify_access,
  ]
}

resource "aws_apigatewayv2_integration" "identify" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.identify.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "post_region_identify" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "POST /regions/{region_id}/identify"
  target             = "integrations/${aws_apigatewayv2_integration.identify.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_identify" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.identify.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# POST /regions/{region_id}/sightings, PATCH /sightings/{sighting_id},
# DELETE /sightings/{sighting_id}
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_sightings" {
  name = "${local.name_prefix}-lambda-sightings-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_sightings_logs" {
  role       = aws_iam_role.lambda_sightings.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_sightings_access" {
  name = "${local.name_prefix}-lambda-sightings-access"
  role = aws_iam_role.lambda_sightings.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadGeminiApiKeyFromSSM"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = [local.gemini_api_key_ssm_parameter_arn]
      },
      {
        Sid    = "PromoteTmpUploadsAndManageUserPhotos"
        Effect = "Allow"
        Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = [
          "${aws_s3_bucket.photos.arn}/tmp/*",
          "${aws_s3_bucket.photos.arn}/users/*",
        ]
      },
      {
        Sid      = "ReadAndAllocateBonusDexOnRegions"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.regions.arn]
      },
      {
        Sid      = "ReadWriteGlobalSpeciesCache"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = [aws_dynamodb_table.species.arn]
      },
      {
        Sid      = "ReadWriteRegionSpecies"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
        Resource = [aws_dynamodb_table.region_species.arn]
      },
      {
        Sid      = "ManageUserUnlocks"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
        Resource = [aws_dynamodb_table.user_unlocks.arn]
      },
      {
        Sid    = "ManageUserSightings"
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
        ]
        Resource = [
          aws_dynamodb_table.user_sightings.arn,
          "${aws_dynamodb_table.user_sightings.arn}/index/by-user-species",
        ]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_sightings" {
  name              = "/aws/lambda/${local.name_prefix}-sightings"
  retention_in_days = 14
}

resource "aws_lambda_function" "sightings" {
  function_name    = "${local.name_prefix}-sightings"
  role             = aws_iam_role.lambda_sightings.arn
  runtime          = "python3.12"
  handler          = "handlers.sightings.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 512
  timeout          = 30

  environment {
    variables = {
      ENVIRONMENT              = var.environment
      GEMINI_API_KEY_SSM_PARAM = var.gemini_api_key_ssm_parameter_name
      GEMINI_MODEL             = var.gemini_model
      REGIONS_TABLE            = aws_dynamodb_table.regions.name
      SPECIES_TABLE            = aws_dynamodb_table.species.name
      REGION_SPECIES_TABLE     = aws_dynamodb_table.region_species.name
      USER_UNLOCKS_TABLE       = aws_dynamodb_table.user_unlocks.name
      USER_SIGHTINGS_TABLE     = aws_dynamodb_table.user_sightings.name
      PHOTOS_BUCKET            = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_sightings,
    aws_iam_role_policy_attachment.lambda_sightings_logs,
    aws_iam_role_policy.lambda_sightings_access,
  ]
}

resource "aws_apigatewayv2_integration" "sightings" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.sightings.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "post_region_sightings" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "POST /regions/{region_id}/sightings"
  target             = "integrations/${aws_apigatewayv2_integration.sightings.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "patch_sighting" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "PATCH /sightings/{sighting_id}"
  target             = "integrations/${aws_apigatewayv2_integration.sightings.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "delete_sighting" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "DELETE /sightings/{sighting_id}"
  target             = "integrations/${aws_apigatewayv2_integration.sightings.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_sightings" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sightings.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# GET /regions/{region_id}/species/{scientific_name}
# PUT /regions/{region_id}/unlocks/{scientific_name}/trophy
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_species_detail" {
  name = "${local.name_prefix}-lambda-species-detail-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_species_detail_logs" {
  role       = aws_iam_role.lambda_species_detail.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_species_detail_access" {
  name = "${local.name_prefix}-lambda-species-detail-access"
  role = aws_iam_role.lambda_species_detail.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ReadSpeciesAndRegionalCatalog"
        Effect = "Allow"
        Action = ["dynamodb:GetItem"]
        Resource = [
          aws_dynamodb_table.species.arn,
          aws_dynamodb_table.region_species.arn,
        ]
      },
      {
        Sid      = "ReadAndUpdateUserUnlocksTrophy"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.user_unlocks.arn]
      },
      {
        Sid    = "ReadUserSightingsTimeline"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = [
          aws_dynamodb_table.user_sightings.arn,
          "${aws_dynamodb_table.user_sightings.arn}/index/by-user-species",
        ]
      },
      {
        Sid      = "PresignUserPhotos"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/users/*"]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_species_detail" {
  name              = "/aws/lambda/${local.name_prefix}-species-detail"
  retention_in_days = 14
}

resource "aws_lambda_function" "species_detail" {
  function_name    = "${local.name_prefix}-species-detail"
  role             = aws_iam_role.lambda_species_detail.arn
  runtime          = "python3.12"
  handler          = "handlers.species_detail.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 512
  timeout          = 30

  environment {
    variables = {
      ENVIRONMENT          = var.environment
      SPECIES_TABLE        = aws_dynamodb_table.species.name
      REGION_SPECIES_TABLE = aws_dynamodb_table.region_species.name
      USER_UNLOCKS_TABLE   = aws_dynamodb_table.user_unlocks.name
      USER_SIGHTINGS_TABLE = aws_dynamodb_table.user_sightings.name
      PHOTOS_BUCKET        = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_species_detail,
    aws_iam_role_policy_attachment.lambda_species_detail_logs,
    aws_iam_role_policy.lambda_species_detail_access,
  ]
}

resource "aws_apigatewayv2_integration" "species_detail" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.species_detail.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_region_species_detail" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /regions/{region_id}/species/{scientific_name}"
  target             = "integrations/${aws_apigatewayv2_integration.species_detail.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "put_unlock_trophy" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "PUT /regions/{region_id}/unlocks/{scientific_name}/trophy"
  target             = "integrations/${aws_apigatewayv2_integration.species_detail.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_species_detail" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.species_detail.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

# ---------------------------------------------------------------------------
# GET /regions/{region_id}/sightings/map
# ---------------------------------------------------------------------------

resource "aws_iam_role" "lambda_sightings_map" {
  name = "${local.name_prefix}-lambda-sightings-map-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_sightings_map_logs" {
  role       = aws_iam_role.lambda_sightings_map.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_sightings_map_read" {
  name = "${local.name_prefix}-lambda-sightings-map-read"
  role = aws_iam_role.lambda_sightings_map.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadRegionMetadata"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.regions.arn]
      },
      {
        Sid      = "BatchReadRegionSpecies"
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem"]
        Resource = [aws_dynamodb_table.region_species.arn]
      },
      {
        Sid    = "QueryUserRegionSightings"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          aws_dynamodb_table.user_sightings.arn,
          "${aws_dynamodb_table.user_sightings.arn}/index/by-user-region",
        ]
      },
      {
        Sid      = "PresignUserSightingThumbnails"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/users/*"]
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "lambda_sightings_map" {
  name              = "/aws/lambda/${local.name_prefix}-sightings-map"
  retention_in_days = 14
}

resource "aws_lambda_function" "sightings_map" {
  function_name    = "${local.name_prefix}-sightings-map"
  role             = aws_iam_role.lambda_sightings_map.arn
  runtime          = "python3.12"
  handler          = "handlers.sightings_map.handler"
  filename         = var.backend_zip_path
  source_code_hash = fileexists(var.backend_zip_path) ? filebase64sha256(var.backend_zip_path) : null
  memory_size      = 256
  timeout          = 10

  environment {
    variables = {
      ENVIRONMENT          = var.environment
      REGIONS_TABLE        = aws_dynamodb_table.regions.name
      REGION_SPECIES_TABLE = aws_dynamodb_table.region_species.name
      USER_SIGHTINGS_TABLE = aws_dynamodb_table.user_sightings.name
      PHOTOS_BUCKET        = aws_s3_bucket.photos.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda_sightings_map,
    aws_iam_role_policy_attachment.lambda_sightings_map_logs,
    aws_iam_role_policy.lambda_sightings_map_read,
  ]
}

resource "aws_apigatewayv2_integration" "sightings_map" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.sightings_map.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_region_sightings_map" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /regions/{region_id}/sightings/map"
  target             = "integrations/${aws_apigatewayv2_integration.sightings_map.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_sightings_map" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sightings_map.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
