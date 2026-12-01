resource "aws_iam_role" "deploy" {
  for_each = local.shared_envs
  name     = "${local.services[each.key]}-github-deploy"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow", Action = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.github_provider_arn }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "${local.github_repo_subject}:environment:${each.key}"
      } }
    }]
  })
}

resource "aws_iam_role_policy" "deploy" {
  for_each = local.shared_envs
  role     = aws_iam_role.deploy[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow", Action = ["s3:ListBucket"], Resource = "arn:aws:s3:::${var.state_bucket}"
        Condition = { StringLike = { "s3:prefix" = ["thinkagora/ephemeral/${each.key}/*"] } }
      },
      { Effect = "Allow", Action = "s3:GetBucketVersioning", Resource = "arn:aws:s3:::${var.state_bucket}" },
      {
        Effect   = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "arn:aws:s3:::${var.state_bucket}/thinkagora/ephemeral/${each.key}/*"
      },
      {
        Effect    = "Allow", Action = ["s3:GetObject"], Resource = "arn:aws:s3:::${var.state_bucket}/thinkagora/ephemeral/qa/lease.json"
        Condition = { StringEquals = { "aws:PrincipalArn" = "${local.iam}/thinkagora-prod-github-deploy" } }
      },
      {
        Effect = "Allow", Resource = "arn:aws:s3:::${local.files[each.key]}"
        Action = [
          "s3:CreateBucket", "s3:DeleteBucket", "s3:ListBucket", "s3:GetBucket*", "s3:GetLifecycleConfiguration",
          "s3:GetAccelerateConfiguration", "s3:GetEncryptionConfiguration", "s3:GetReplicationConfiguration", "s3:PutBucketPublicAccessBlock",
          "s3:PutBucketTagging", "s3:PutLifecycleConfiguration", "s3:ListTagsForResource", "s3:TagResource"
        ]
      },
      { Effect = "Allow", Action = ["s3:DeleteObject"], Resource = "arn:aws:s3:::${local.files[each.key]}/smoke/*" },
      {
        Effect = "Allow", Resource = "*"
        Action = [
          "ec2:Describe*", "ec2:CreateVpc", "ec2:ModifyVpcAttribute", "ec2:CreateSubnet", "ec2:CreateInternetGateway",
          "ec2:AttachInternetGateway", "ec2:CreateRouteTable", "ec2:CreateRoute", "ec2:AssociateRouteTable",
          "ec2:CreateSecurityGroup", "ec2:DeleteRoute", "ec2:DisassociateRouteTable", "ec2:DetachInternetGateway"
        ]
        Condition = { StringEquals = { "aws:RequestedRegion" = var.region } }
      },
      {
        Effect = "Allow", Resource = "*"
        Action = ["ec2:DeleteVpc", "ec2:DeleteSubnet", "ec2:DeleteInternetGateway", "ec2:DeleteRouteTable", "ec2:DeleteSecurityGroup",
        "ec2:AuthorizeSecurityGroupIngress", "ec2:AuthorizeSecurityGroupEgress", "ec2:RevokeSecurityGroupEgress", "ec2:RevokeSecurityGroupIngress"]
        Condition = { StringEquals = {
          "aws:RequestedRegion"         = var.region
          "ec2:ResourceTag/Project"     = "ThinkAgora"
          "ec2:ResourceTag/Environment" = each.key
        } }
      },
      {
        Effect   = "Allow"
        Action   = ["ec2:AuthorizeSecurityGroupIngress", "ec2:AuthorizeSecurityGroupEgress"]
        Resource = "arn:aws:ec2:${var.region}:${local.account}:security-group-rule/*"
        Condition = { StringEquals = {
          "aws:RequestTag/Project"     = "ThinkAgora"
          "aws:RequestTag/Environment" = each.key
        } }
      },
      {
        Effect = "Allow", Action = "ec2:CreateTags", Resource = "*"
        Condition = { StringEquals = {
          "aws:RequestedRegion" = var.region
          "ec2:CreateAction"    = ["CreateVpc", "CreateSubnet", "CreateInternetGateway", "CreateRouteTable", "CreateSecurityGroup", "AuthorizeSecurityGroupIngress", "AuthorizeSecurityGroupEgress"]
        } }
      },
      {
        Effect = "Allow", Resource = "*"
        Action = ["ecs:RegisterTaskDefinition", "ecs:DescribeTaskDefinition", "ecs:ListTaskDefinitions", "ecs:ListTagsForResource", "ecs:DeregisterTaskDefinition",
        "rds:Describe*", "logs:DescribeLogGroups", "kms:DescribeKey"]
        Condition = { StringEquals = { "aws:RequestedRegion" = var.region } }
      },
      {
        Effect = "Allow"
        Action = ["ecs:CreateCluster", "ecs:DeleteCluster", "ecs:DescribeClusters", "ecs:ListServices", "ecs:CreateService", "ecs:DeleteService", "ecs:DescribeServices", "ecs:UpdateService", "ecs:TagResource"]
        Resource = [
          "arn:aws:ecs:${var.region}:${local.account}:cluster/${local.services[each.key]}",
          "arn:aws:ecs:${var.region}:${local.account}:service/${local.services[each.key]}/${local.services[each.key]}",
          "arn:aws:ecs:${var.region}:${local.account}:task-definition/${local.services[each.key]}:*"
        ]
      },
      {
        Effect = "Allow"
        Action = ["rds:CreateDBInstance", "rds:DeleteDBInstance", "rds:CreateDBSubnetGroup", "rds:DeleteDBSubnetGroup", "rds:AddTagsToResource", "rds:ListTagsForResource"]
        Resource = [
          "arn:aws:rds:${var.region}:${local.account}:db:${local.services[each.key]}",
          "arn:aws:rds:${var.region}:${local.account}:subgrp:${local.services[each.key]}",
          "arn:aws:rds:${var.region}:${local.account}:og:default:*",
          "arn:aws:rds:${var.region}:${local.account}:pg:default.*",
          "arn:aws:rds:${var.region}:${local.account}:secgrp:default"
        ]
      },
      {
        Effect = "Allow", Action = ["secretsmanager:CreateSecret", "secretsmanager:TagResource"], Resource = "arn:aws:secretsmanager:${var.region}:${local.account}:secret:rds!*"
      },
      {
        Effect   = "Allow", Action = ["logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:ListTagsForResource", "logs:ListTagsLogGroup", "logs:TagResource", "logs:TagLogGroup"]
        Resource = ["arn:aws:logs:${var.region}:${local.account}:log-group:/ecs/${local.services[each.key]}", "arn:aws:logs:${var.region}:${local.account}:log-group:/ecs/${local.services[each.key]}:*"]
      },
      {
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = [aws_iam_role.task[each.key].arn, aws_iam_role.execution[each.key].arn]
        Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } }
      },
      {
        Effect    = "Allow", Action = "iam:CreateServiceLinkedRole", Resource = "*"
        Condition = { StringEquals = { "iam:AWSServiceName" = ["ecs.amazonaws.com", "rds.amazonaws.com"] } }
      }
    ]
  })
}

resource "aws_iam_role" "cleanup" {
  for_each = local.shared_envs
  name     = "${local.services[each.key]}-github-cleanup"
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

locals {
  cleanup_actions = "^[^:]+:(Describe|Get|List|Delete|Deregister|Detach|Disassociate|Revoke|UpdateService)|^s3:Put(Object|BucketPublicAccessBlock|LifecycleConfiguration)$"
  cleanup_statements = {
    for env in keys(local.shared_envs) : env => [
      for statement in jsondecode(aws_iam_role_policy.deploy[env].policy).Statement :
      merge(statement, { Action = [for action in flatten([statement.Action]) : action if can(regex(local.cleanup_actions, action))] })
      if anytrue([for action in flatten([statement.Action]) : can(regex(local.cleanup_actions, action))])
    ]
  }
}

resource "aws_iam_role_policy" "cleanup" {
  for_each = local.shared_envs
  role     = aws_iam_role.cleanup[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = local.cleanup_statements[each.key]
  })
}
