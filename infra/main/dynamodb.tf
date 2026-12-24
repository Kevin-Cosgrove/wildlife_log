resource "aws_dynamodb_table" "regions" {
  name         = "${local.name_prefix}-regions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "region_id"

  attribute {
    name = "region_id"
    type = "S"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }
}

resource "aws_dynamodb_table" "species" {
  name         = "${local.name_prefix}-species"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "scientific_name"

  attribute {
    name = "scientific_name"
    type = "S"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }
}

resource "aws_dynamodb_table" "region_species" {
  name         = "${local.name_prefix}-region-species"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "region_id"
  range_key    = "scientific_name"

  attribute {
    name = "region_id"
    type = "S"
  }

  attribute {
    name = "scientific_name"
    type = "S"
  }

  attribute {
    name = "dex_number"
    type = "N"
  }

  global_secondary_index {
    name            = "by-dex-number"
    hash_key        = "region_id"
    range_key       = "dex_number"
    projection_type = "ALL"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }
}

resource "aws_dynamodb_table" "user_unlocks" {
  name         = "${local.name_prefix}-user-unlocks"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_region_key"
  range_key    = "scientific_name"

  attribute {
    name = "user_region_key"
    type = "S"
  }

  attribute {
    name = "scientific_name"
    type = "S"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }
}

resource "aws_dynamodb_table" "user_sightings" {
  name         = "${local.name_prefix}-user-sightings"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "sighting_id"

  attribute {
    name = "user_id"
    type = "S"
  }

  attribute {
    name = "sighting_id"
    type = "S"
  }

  attribute {
    name = "user_region_key"
    type = "S"
  }

  attribute {
    name = "user_species_key"
    type = "S"
  }

  attribute {
    name = "observed_at"
    type = "S"
  }

  global_secondary_index {
    name            = "by-user-region"
    hash_key        = "user_region_key"
    range_key       = "observed_at"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "by-user-species"
    hash_key        = "user_species_key"
    range_key       = "observed_at"
    projection_type = "ALL"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }
}
