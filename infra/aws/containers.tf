resource "aws_ecs_cluster" "app" {
  for_each = local.environments
  name     = local.services[each.key]
}

resource "aws_cloudwatch_log_group" "app" {
  for_each          = local.environments
  name              = "/ecs/${local.services[each.key]}"
  retention_in_days = 14
}

resource "aws_iam_role" "task" {
  for_each           = local.environments
  name               = "${local.services[each.key]}-task"
  assume_role_policy = local.ecs_trust
}

resource "aws_iam_role_policy" "task" {
  for_each = local.environments
  role     = aws_iam_role.task[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.files[each.key].arn}/smoke/*"
    }]
  })
}

resource "aws_iam_role" "execution" {
  for_each           = local.environments
  name               = "${local.services[each.key]}-execution"
  assume_role_policy = local.ecs_trust
}

resource "aws_iam_role_policy_attachment" "execution" {
  for_each   = local.environments
  role       = aws_iam_role.execution[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "db_credentials" {
  for_each = local.environments
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow", Action = "secretsmanager:GetSecretValue"
      Resource = aws_db_instance.app[each.key].master_user_secret[0].secret_arn
    }]
  })
}

resource "aws_iam_role_policy" "tunnel_token" {
  for_each = local.environments
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameters"
      Resource = var.cloudflare_tunnel_parameter_arns[each.key]
    }]
  })
}

resource "aws_ecs_task_definition" "app" {
  for_each                 = local.environments
  family                   = local.services[each.key]
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.execution[each.key].arn
  task_role_arn            = aws_iam_role.task[each.key].arn

  container_definitions = jsonencode([
    for component in setunion(local.components, toset(["cloudflared"])) : merge({
      name      = component
      image     = component == "cloudflared" ? "cloudflare/cloudflared:2026.11.2" : "${aws_ecr_repository.app[component].repository_url}:bootstrap"
      essential = true
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.app[each.key].name
          awslogs-region        = var.region
          awslogs-stream-prefix = component
        }
      }
      }, component == "frontend" ? {
      portMappings = [{ containerPort = 8080, protocol = "tcp" }]
      } : null, component == "backend" ? {
      environment = [
        { name = "PORT", value = "8081" },
        { name = "PGHOST", value = aws_db_instance.app[each.key].address },
        { name = "PGDATABASE", value = "thinkagora" },
        { name = "PGCONNECT_TIMEOUT", value = "8" },
        { name = "SMOKE_BUCKET", value = aws_s3_bucket.files[each.key].id },
        { name = "N8N_WEBHOOK_URL", value = "http://127.0.0.1:5678/webhook/thinkagora-ping" }
      ]
      secrets = [
        { name = "PGUSER", valueFrom = "${aws_db_instance.app[each.key].master_user_secret[0].secret_arn}:username::" },
        { name = "PGPASSWORD", valueFrom = "${aws_db_instance.app[each.key].master_user_secret[0].secret_arn}:password::" }
      ]
      healthCheck = {
        command     = ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/integration').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
        interval    = 15
        timeout     = 5
        retries     = 3
        startPeriod = 180
      }
      } : null, component == "cloudflared" ? {
      command = ["tunnel", "--no-autoupdate", "--protocol", "http2", "run"]
      secrets = [{ name = "TUNNEL_TOKEN", valueFrom = var.cloudflare_tunnel_parameter_arns[each.key] }]
    } : null)
  ])
}

resource "aws_ecs_service" "app" {
  for_each        = local.environments
  name            = local.services[each.key]
  cluster         = aws_ecs_cluster.app[each.key].id
  task_definition = aws_ecs_task_definition.app[each.key].arn
  launch_type     = "FARGATE"

  # El pipeline instala primero los digests y levanta una tarea al verificar.
  desired_count = 0

  network_configuration {
    subnets          = [for k, s in local.subnets : aws_subnet.public[k].id if s.env == each.key]
    security_groups  = [aws_security_group.task[each.key].id]
    assign_public_ip = true
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  lifecycle { ignore_changes = [desired_count, task_definition] }

  depends_on = [aws_iam_role_policy_attachment.execution, aws_iam_role_policy.db_credentials, aws_iam_role_policy.tunnel_token, aws_iam_role_policy.task]
}
