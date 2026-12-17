# Solo el entorno prod aprobado puede crear registros. Revocar retirando
# el objeto vigente del bucket versionado con una identidad administrativa.
resource "aws_iam_role_policy" "verify_release" {
  count = local.shared ? 1 : 0
  role  = aws_iam_role.deploy["prod"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "s3:PutObject"
      Resource  = "arn:aws:s3:::${var.state_bucket}/thinkagora/verified/*.json"
      Condition = { StringEquals = { "s3:if-none-match" = "*" } }
    }]
  })
}

resource "aws_iam_role" "recreate" {
  count = local.shared ? 1 : 0
  name  = "thinkagora-prod-github-recreate"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow", Action = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.github_provider_arn }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "${local.github_repo_subject}:environment:prod-recreate"
      } }
    }]
  })
}

resource "aws_iam_role_policy" "recreate" {
  count = local.shared ? 1 : 0
  role  = aws_iam_role.recreate[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      for s in jsondecode(aws_iam_role_policy.deploy["prod"].policy).Statement : s
      if !strcontains(jsonencode(s.Resource), "/ephemeral/qa/")
      ], [
      {
        Effect   = "Allow", Action = "s3:GetObject"
        Resource = "arn:aws:s3:::${var.state_bucket}/thinkagora/verified/*.json"
      },
      {
        Effect   = "Allow", Action = "ecr:DescribeImages"
        Resource = [for repo in aws_ecr_repository.app : repo.arn]
      }
    ])
  })
}
