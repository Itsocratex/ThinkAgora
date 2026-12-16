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

variable "stack" {
  type = string
  validation {
    condition     = contains(["shared", "qa", "prod"], var.stack)
    error_message = "Elige shared, qa o prod."
  }
}

variable "state_bucket" {
  type        = string
  description = "Bucket privado que guarda los estados y sus plazos de limpieza."
}

variable "github_oidc_subject" {
  type        = string
  default     = null
  description = "Valor sub exacto del repositorio GitHub en la rama main, incluidos IDs cuando correspondan."

  validation {
    condition     = var.stack != "shared" || can(regex("^repo:[A-Za-z0-9_@.-]+/[A-Za-z0-9_@.-]+:ref:refs/heads/main$", var.github_oidc_subject))
    error_message = "Indica el sub exacto de GitHub para refs/heads/main."
  }
}

variable "github_oidc_provider_arn" {
  type        = string
  default     = null
  description = "ARN del proveedor OIDC de GitHub si ya existe en la cuenta."
}

variable "release_images" {
  type    = map(string)
  default = {}
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = "ThinkAgora", Purpose = "InfrastructureSmoke", Environment = var.stack }
  }
}

data "aws_caller_identity" "current" {}
data "aws_availability_zones" "available" {
  count = local.shared ? 0 : 1
  state = "available"
}

locals {
  components = toset(["frontend", "backend", "n8n"])
  shared     = var.stack == "shared"
  cidrs = {
    qa   = "10.61.0.0/16"
    prod = "10.62.0.0/16"
  }
  environments = { for env, cidr in local.cidrs : env => cidr if var.stack == env }
  shared_envs  = local.shared ? local.cidrs : {}
  azs          = local.shared ? [] : slice(data.aws_availability_zones.available[0].names, 0, 2)
  services     = { for env in keys(local.cidrs) : env => "thinkagora-${env}" }
  account      = data.aws_caller_identity.current.account_id
  iam          = "arn:aws:iam::${local.account}:role"
  registry     = "${local.account}.dkr.ecr.${var.region}.amazonaws.com"
  files        = { for env, service in local.services : env => "${service}-files-${local.account}-${var.region}" }
  hostnames = {
    qa   = "qa-thinkagora.mateoyunga.dev"
    prod = "prod-thinkagora.mateoyunga.dev"
  }
  github_provider_arn = local.shared ? (var.github_oidc_provider_arn == null ? aws_iam_openid_connect_provider.github[0].arn : var.github_oidc_provider_arn) : null
  github_repo_subject = local.shared ? trimsuffix(var.github_oidc_subject, ":ref:refs/heads/main") : null
  tunnel_parameters = {
    for env in keys(local.cidrs) : env => "arn:aws:ssm:${var.region}:${local.account}:parameter/thinkagora/cloudflare/${env}"
  }
  ecs_trust = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ecs-tasks.amazonaws.com" } }]
  })
}

resource "aws_ecr_repository" "app" {
  for_each             = local.shared ? local.components : toset([])
  name                 = "thinkagora/${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = local.shared && var.github_oidc_provider_arn == null ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "publisher" {
  count = local.shared ? 1 : 0
  name  = "thinkagora-github-publisher"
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
  count = local.shared ? 1 : 0
  role  = aws_iam_role.publisher[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload", "ecr:InitiateLayerUpload", "ecr:PutImage", "ecr:UploadLayerPart", "ecr:DescribeImages"], Resource = [for repo in aws_ecr_repository.app : repo.arn] }
    ]
  })
}

output "release_settings" {
  value = local.shared ? {
    AWS_REGION             = var.region
    AWS_STATE_BUCKET       = var.state_bucket
    AWS_PUBLISHER_ROLE     = aws_iam_role.publisher[0].arn
    AWS_QA_DEPLOY_ROLE     = aws_iam_role.deploy["qa"].arn
    AWS_PROD_RECREATE_ROLE = aws_iam_role.recreate[0].arn
    AWS_PROD_DEPLOY_ROLE   = aws_iam_role.deploy["prod"].arn
    AWS_QA_CLEANUP_ROLE    = aws_iam_role.cleanup["qa"].arn
    AWS_PROD_CLEANUP_ROLE  = aws_iam_role.cleanup["prod"].arn
  } : null
}

output "environment_urls" {
  value = { for env, hostname in local.hostnames : env => "https://${hostname}" }
}
