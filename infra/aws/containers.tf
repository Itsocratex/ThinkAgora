locals {
  llm_parameters = {
    for env in keys(local.cidrs) : env => {
      for key in [
        "ANTHROPIC_API_KEY", "LLM_EXECUTION_MAX_TOKENS", "LLM_EXECUTION_TIMEOUT_MS",
        "LLM_TUTOR_MODEL", "LLM_TUTOR_MAX_OUTPUT_TOKENS", "LLM_TUTOR_TIMEOUT_MS",
        "LLM_EVALUATOR_MODEL", "LLM_EVALUATOR_MAX_OUTPUT_TOKENS", "LLM_EVALUATOR_TIMEOUT_MS"
      ] : key => "arn:aws:ssm:${var.region}:${local.account}:parameter/thinkagora/llm/${env}/${key}"
    }
  }
}

resource "aws_ecs_cluster" "app" {
  for_each = local.environments
  name     = local.services[each.key]
}

variable "release_ref" {
  description = "SHA e identificador de ejecución para localizar los streams de una entrega."
  type        = string
  default     = "manual"
}

# El estado shared conserva los eventos después de destruir QA y PROD.
resource "aws_cloudwatch_log_group" "app" {
  for_each          = local.shared_envs
  name              = "/ecs/${local.services[each.key]}"
  retention_in_days = 14
  tags              = { Environment = each.key }
}

resource "aws_iam_role" "task" {
  for_each           = local.shared_envs
  name               = "${local.services[each.key]}-task"
  assume_role_policy = local.ecs_trust
}

resource "aws_iam_role_policy" "task" {
  for_each = local.shared_envs
  role     = aws_iam_role.task[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
      Resource = "arn:aws:s3:::${local.files[each.key]}/smoke/*"
    }]
  })
}

resource "aws_iam_role" "execution" {
  for_each           = local.shared_envs
  name               = "${local.services[each.key]}-execution"
  assume_role_policy = local.ecs_trust
}

resource "aws_iam_role_policy_attachment" "execution" {
  for_each   = local.shared_envs
  role       = aws_iam_role.execution[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "db_credentials" {
  for_each = local.shared_envs
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow", Action = "secretsmanager:GetSecretValue"
      Resource = "arn:aws:secretsmanager:${var.region}:${local.account}:secret:rds!*"
      Condition = { StringEquals = {
        "aws:ResourceTag/aws:rds:primaryDBInstanceArn" = "arn:aws:rds:${var.region}:${local.account}:db:${local.services[each.key]}"
      } }
    }]
  })
}

resource "aws_iam_role_policy" "tunnel_token" {
  for_each = local.shared_envs
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameters"
      Resource = concat([local.tunnel_parameters[each.key]], values(local.llm_parameters[each.key]))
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
  execution_role_arn       = "${local.iam}/${local.services[each.key]}-execution"
  task_role_arn            = "${local.iam}/${local.services[each.key]}-task"

  container_definitions = jsonencode([
    for component in setunion(local.components, toset(["cloudflared"])) : merge({
      name      = component
      image     = component == "cloudflared" ? "cloudflare/cloudflared:2026.11.2@sha256:55c7e3e8d89d5e8d20b75a82f3602cbf98e06db406e73e282073cfdc5a9a3af6" : var.release_images[component]
      essential = true
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = "/ecs/${local.services[each.key]}"
          awslogs-region        = var.region
          awslogs-stream-prefix = "${var.release_ref}/${component}"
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
      secrets = concat([
        { name = "PGUSER", valueFrom = "${aws_db_instance.app[each.key].master_user_secret[0].secret_arn}:username::" },
        { name = "PGPASSWORD", valueFrom = "${aws_db_instance.app[each.key].master_user_secret[0].secret_arn}:password::" }
      ], [for key, arn in local.llm_parameters[each.key] : { name = key, valueFrom = arn }])
      healthCheck = {
        command     = ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/integration').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
        interval    = 15
        timeout     = 5
        retries     = 3
        startPeriod = 180
      }
      } : null, component == "cloudflared" ? {
      command = ["tunnel", "--no-autoupdate", "--protocol", "http2", "run"]
      secrets = [{ name = "TUNNEL_TOKEN", valueFrom = local.tunnel_parameters[each.key] }]
    } : null)
  ])

  lifecycle {
    precondition {
      condition = toset(keys(var.release_images)) == local.components && alltrue([
        for name, image in var.release_images : startswith(image, "${local.registry}/thinkagora/${name}@sha256:") && can(regex("@sha256:[0-9a-f]{64}$", image))
      ])
      error_message = "Usa los digests de frontend, backend y n8n del ECR de ThinkAgora."
    }
  }
}

resource "aws_ecs_service" "app" {
  for_each        = local.environments
  name            = local.services[each.key]
  cluster         = aws_ecs_cluster.app[each.key].id
  task_definition = aws_ecs_task_definition.app[each.key].arn
  launch_type     = "FARGATE"

  desired_count = 1

  network_configuration {
    subnets          = [for k, s in local.subnets : aws_subnet.public[k].id if s.env == each.key]
    security_groups  = [aws_security_group.task[each.key].id]
    assign_public_ip = true
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  depends_on = [aws_vpc_security_group_egress_rule.aws_https, aws_vpc_security_group_egress_rule.cloudflare_tunnel, aws_vpc_security_group_ingress_rule.db_from_task, aws_vpc_security_group_egress_rule.task_to_db, aws_route_table_association.public]
}
