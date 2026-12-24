mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
      arn        = "arn:aws:iam::123456789012:root"
      user_id    = "123456789012"
    }
  }
}

run "default_without_route53_zone" {
  command = plan

  assert {
    condition     = length(aws_iam_role_policy.github_deploy_dns) == 0
    error_message = "Deploy DNS IAM policy should not be created when route53_zone_id is null."
  }
}

run "zone_scoped_route53_and_acm_policy" {
  command = plan

  variables {
    route53_zone_id = "Z0123456789ABCDEF"
  }

  assert {
    condition     = length(aws_iam_role_policy.github_deploy_dns) == 1
    error_message = "Deploy DNS IAM policy should be created when route53_zone_id is set."
  }

  assert {
    condition     = strcontains(aws_iam_role_policy.github_deploy_dns[0].policy, "arn:aws:route53:::hostedzone/Z0123456789ABCDEF")
    error_message = "Route 53 IAM permissions must be scoped strictly to the configured hosted zone ARN."
  }

  assert {
    condition     = strcontains(aws_iam_role_policy.github_deploy_dns[0].policy, "aws:ResourceTag/Project")
    error_message = "Destructive ACM permissions must be conditioned on the Project resource tag."
  }
}

run "reject_invalid_route53_zone_id" {
  command = plan

  variables {
    route53_zone_id = "invalid-zone-id"
  }

  expect_failures = [
    var.route53_zone_id,
  ]
}
