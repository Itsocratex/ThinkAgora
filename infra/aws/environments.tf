locals {
  subnets = merge([
    for env, cidr in local.environments : {
      for index, az in local.azs : "${env}-${index}" => { env = env, az = az, index = index }
    }
  ]...)
}

resource "aws_vpc" "app" {
  for_each             = local.environments
  cidr_block           = each.value
  enable_dns_support   = true
  enable_dns_hostnames = true
}

resource "aws_subnet" "public" {
  for_each          = local.subnets
  vpc_id            = aws_vpc.app[each.value.env].id
  availability_zone = each.value.az
  cidr_block        = cidrsubnet(local.environments[each.value.env], 8, each.value.index)
}

resource "aws_subnet" "database" {
  for_each          = local.subnets
  vpc_id            = aws_vpc.app[each.value.env].id
  availability_zone = each.value.az
  cidr_block        = cidrsubnet(local.environments[each.value.env], 8, each.value.index + 16)
}

resource "aws_internet_gateway" "app" {
  for_each = local.environments
  vpc_id   = aws_vpc.app[each.key].id
}

resource "aws_route_table" "public" {
  for_each = local.environments
  vpc_id   = aws_vpc.app[each.key].id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.app[each.key].id
  }
}

resource "aws_route_table_association" "public" {
  for_each       = local.subnets
  subnet_id      = aws_subnet.public[each.key].id
  route_table_id = aws_route_table.public[each.value.env].id
}

resource "aws_security_group" "task" {
  for_each    = local.environments
  name        = "${local.services[each.key]}-task"
  description = "Private container ports"
  vpc_id      = aws_vpc.app[each.key].id
}

resource "aws_security_group" "database" {
  for_each    = local.environments
  name        = "${local.services[each.key]}-db"
  description = "PostgreSQL from the ECS task"
  vpc_id      = aws_vpc.app[each.key].id
}

resource "aws_vpc_security_group_egress_rule" "aws_https" {
  for_each          = local.environments
  security_group_id = aws_security_group.task[each.key].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "cloudflare_tunnel" {
  for_each          = local.environments
  security_group_id = aws_security_group.task[each.key].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 7844
  to_port           = 7844
}

resource "aws_vpc_security_group_egress_rule" "task_to_db" {
  for_each                     = local.environments
  security_group_id            = aws_security_group.task[each.key].id
  referenced_security_group_id = aws_security_group.database[each.key].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "db_from_task" {
  for_each                     = local.environments
  security_group_id            = aws_security_group.database[each.key].id
  referenced_security_group_id = aws_security_group.task[each.key].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_s3_bucket" "files" {
  for_each = local.environments
  bucket   = "thinkagora-${each.key}-files-${data.aws_caller_identity.current.account_id}-${var.region}"
}

resource "aws_s3_bucket_public_access_block" "files" {
  for_each                = local.environments
  bucket                  = aws_s3_bucket.files[each.key].id
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "smoke" {
  for_each = local.environments
  bucket   = aws_s3_bucket.files[each.key].id

  rule {
    id     = "expire-abandoned-probes"
    status = "Enabled"

    filter { prefix = "smoke/" }
    expiration { days = 1 }
  }
}

resource "aws_db_subnet_group" "app" {
  for_each   = local.environments
  name       = local.services[each.key]
  subnet_ids = [for k, s in local.subnets : aws_subnet.database[k].id if s.env == each.key]
}

resource "aws_db_instance" "app" {
  for_each                    = local.environments
  identifier                  = local.services[each.key]
  engine                      = "postgres"
  engine_version              = "16"
  instance_class              = "db.t4g.micro"
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  db_name                     = "thinkagora"
  username                    = "thinkagora_admin"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.app[each.key].name
  vpc_security_group_ids      = [aws_security_group.database[each.key].id]
  publicly_accessible         = false
  backup_retention_period     = each.key == "prod" ? 7 : 1
  skip_final_snapshot         = each.key == "qa"
  final_snapshot_identifier   = each.key == "prod" ? "thinkagora-prod-final" : null
}
