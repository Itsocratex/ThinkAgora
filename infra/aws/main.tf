terraform {
  required_version = ">= 1.10, < 2.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  backend "s3" {}
}

variable "region" {
  type = string
}

variable "github_oidc_subject" {
  type        = string
  description = "Valor sub exacto del repositorio GitHub en la rama main, incluidos IDs cuando correspondan."

  validation {
    condition     = can(regex("^repo:[A-Za-z0-9_@.-]+/[A-Za-z0-9_@.-]+:ref:refs/heads/main$", var.github_oidc_subject))
    error_message = "Indica el sub exacto de GitHub para refs/heads/main."
  }
}

variable "github_oidc_provider_arn" {
  type        = string
  default     = null
  description = "ARN del proveedor OIDC de GitHub si ya existe en la cuenta."
}

variable "cloudflare_tunnel_parameter_arns" {
  type = object({
    qa   = string
    prod = string
  })
  description = "ARNs de los parámetros SecureString con los tokens de los túneles."
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = "ThinkAgora", Purpose = "InfrastructureSmoke" }
  }
}

data "aws_caller_identity" "current" {}
data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  components = toset(["frontend", "backend", "n8n"])
  environments = {
    qa   = "10.61.0.0/16"
    prod = "10.62.0.0/16"
  }
  azs      = slice(data.aws_availability_zones.available.names, 0, 2)
  services = { for k, v in local.environments : k => "thinkagora-${k}" }
  hostnames = {
    qa   = "qa-thinkagora.mateoyunga.dev"
    prod = "prod-thinkagora.mateoyunga.dev"
  }
  github_provider_arn = var.github_oidc_provider_arn == null ? aws_iam_openid_connect_provider.github[0].arn : var.github_oidc_provider_arn
  github_repo_subject = trimsuffix(var.github_oidc_subject, ":ref:refs/heads/main")
  ecs_trust = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ecs-tasks.amazonaws.com" } }]
  })
}

resource "aws_ecr_repository" "app" {
  for_each             = local.components
  name                 = "thinkagora/${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.github_oidc_provider_arn == null ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "publisher" {
  name = "thinkagora-github-publisher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow", Action = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.github_provider_arn }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = var.github_oidc_subject
      } }
    }]
  })
}

resource "aws_iam_role_policy" "publisher" {
  role = aws_iam_role.publisher.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload", "ecr:InitiateLayerUpload", "ecr:PutImage", "ecr:UploadLayerPart", "ecr:DescribeImages"], Resource = [for repo in aws_ecr_repository.app : repo.arn] }
    ]
  })
}

output "release_settings" {
  value = {
    AWS_REGION           = var.region
    AWS_PUBLISHER_ROLE   = aws_iam_role.publisher.arn
    AWS_QA_DEPLOY_ROLE   = aws_iam_role.deploy["qa"].arn
    AWS_PROD_DEPLOY_ROLE = aws_iam_role.deploy["prod"].arn
  }
}

output "environment_urls" {
  value = { for env, hostname in local.hostnames : env => "https://${hostname}" }
}
