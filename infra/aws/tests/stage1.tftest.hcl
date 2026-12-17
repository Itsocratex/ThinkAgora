mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b"] }
  }
}

variables {
  region              = "us-east-1"
  state_bucket        = "test-terraform-state"
  github_oidc_subject = "repo:example/thinkagora:ref:refs/heads/main"
  stack               = "shared"
  release_images = {
    for name in ["frontend", "backend", "n8n"] :
    name => "123456789012.dkr.ecr.us-east-1.amazonaws.com/thinkagora/${name}@sha256:${format("%064d", 1)}"
  }
}

run "shared" {
  command = apply

  assert {
    condition = (
      strcontains(aws_iam_role.recreate[0].assume_role_policy, ":environment:prod-recreate") &&
      !strcontains(aws_iam_role_policy.recreate[0].policy, "/ephemeral/qa/") &&
      [for stmt in jsondecode(aws_iam_role_policy.recreate[0].policy).Statement :
        stmt.Action if strcontains(jsonencode(stmt.Resource), "/verified/")
      ] == ["s3:GetObject"] &&
      jsondecode(aws_iam_role_policy.verify_release[0].policy).Statement[0].Action == "s3:PutObject"
    )
    error_message = "Recrear PROD solo debe permitir lectura del registro y no debe modificar QA."
  }

  assert {
    condition = alltrue([
      for env, policy in aws_iam_role_policy.tunnel_token :
      length(jsondecode(policy.policy).Statement[0].Resource) == 10 &&
      alltrue([for arn in jsondecode(policy.policy).Statement[0].Resource :
        strcontains(arn, "/llm/${env}/") || endswith(arn, "/cloudflare/${env}")
      ])
    ])
    error_message = "Cada rol de ejecución necesita los parámetros de su propio entorno."
  }

  assert {
    condition = length(aws_cloudwatch_log_group.app) == 2 && alltrue([
      for env, group in aws_cloudwatch_log_group.app :
      group.name == "/ecs/thinkagora-${env}" && group.retention_in_days == 14 && group.tags.Environment == env
    ])
    error_message = "shared debe conservar los logs de QA y PROD por 14 días."
  }

  assert {
    condition = alltrue(flatten([
      for roles in [aws_iam_role_policy.deploy, aws_iam_role_policy.cleanup] : [
        for env, role in roles : [
          for action in ["ec2:DeleteRoute", "ec2:DisassociateRouteTable", "ec2:DetachInternetGateway"] :
          [
            for s in jsondecode(role.policy).Statement : try(s.Condition.StringEquals, {})
            if contains(flatten([s.Action]), action)
            ] == [{
              "aws:RequestedRegion"         = var.region
              "ec2:ResourceTag/Project"     = "ThinkAgora"
              "ec2:ResourceTag/Environment" = env
          }]
        ]
      ]
    ]))
    error_message = "Cada acción de red destructiva debe estar aislada por proyecto y entorno."
  }

  assert {
    condition = alltrue(flatten([
      for roles in [aws_iam_role_policy.deploy, aws_iam_role_policy.cleanup] : [
        for env, role in roles : !strcontains(role.policy, "logs:DeleteLogGroup")
      ]
    ]))
    error_message = "Los roles temporales no pueden eliminar grupos de logs."
  }
}

run "qa" {
  command   = plan
  state_key = "qa"
  variables { stack = "qa" }
  assert {
    condition     = length(aws_cloudwatch_log_group.app) == 0
    error_message = "La limpieza de QA no debe gestionar los logs."
  }
}

run "prod" {
  command   = plan
  state_key = "prod"
  variables { stack = "prod" }
  assert {
    condition     = length(aws_cloudwatch_log_group.app) == 0
    error_message = "La limpieza de PROD no debe gestionar los logs."
  }
}
