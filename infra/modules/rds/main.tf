# RDS module (P1-05, INF-304). PostgreSQL 18 on db.t4g.micro, gp3 with
# autoscaling ceiling, storage + PI encrypted with a dedicated CMK,
# TLS forced via parameter group, not publicly accessible, deletion
# protection on. Master credential is RDS-managed in Secrets Manager
# (P1-06 amendment) — Terraform never sees the value.

terraform {
  required_version = ">= 1.12"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "storage_key" {
  # In a KMS key policy, Resource "*" means "this key" — not all resources.
  #checkov:skip=CKV_AWS_109:KMS key policy — Resource "*" is scoped to this key by definition
  #checkov:skip=CKV_AWS_111:KMS key policy — Resource "*" is scoped to this key by definition
  #checkov:skip=CKV_AWS_356:KMS key policy — Resource "*" is scoped to this key by definition
  statement {
    sid       = "AccountRootAdmin"
    effect    = "Allow"
    actions   = ["kms:*"]
    resources = ["*"]

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
}

resource "aws_kms_key" "rds" {
  description         = "${var.name_prefix} RDS storage + Performance Insights encryption"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.storage_key.json

  tags = merge(var.tags, { Name = "${var.name_prefix}-rds" })
}

resource "aws_kms_alias" "rds" {
  name          = "alias/${var.name_prefix}-rds"
  target_key_id = aws_kms_key.rds.key_id
}

data "aws_iam_policy_document" "monitoring_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["monitoring.rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "monitoring" {
  name               = "${var.name_prefix}-rds-monitoring"
  assume_role_policy = data.aws_iam_policy_document.monitoring_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "monitoring" {
  role       = aws_iam_role.monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

resource "aws_db_subnet_group" "this" {
  name       = "${var.name_prefix}-db"
  subnet_ids = var.db_subnet_ids

  tags = merge(var.tags, { Name = "${var.name_prefix}-db-subnets" })
}

# TLS is mandatory (NFR-203): plaintext connections are refused server-side.
resource "aws_db_parameter_group" "this" {
  name        = "${var.name_prefix}-pg18"
  family      = "postgres18"
  description = "${var.name_prefix}: force SSL"

  parameter {
    name  = "rds.force_ssl"
    value = "1"

    # Static parameter: RDS only applies it at reboot. Declaring the
    # apply_method removes the perpetual in-place diff.
    apply_method = "pending-reboot"
  }

  tags = var.tags
}

resource "aws_db_instance" "this" {
  #checkov:skip=CKV_AWS_161:IAM DB auth unused — app authenticates with the RDS-managed credential per D§13
  #checkov:skip=CKV_AWS_338:DB log retention is governed by the FR-182 log groups (P1-10), not this instance
  #checkov:skip=CKV_AWS_157:Multi-AZ is a per-env decision (dev: false for cost per INF-301 amendment posture; prod decided at P10-02)
  identifier = "${var.name_prefix}-postgres"

  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = var.instance_class

  allocated_storage     = var.allocated_storage
  max_allocated_storage = var.max_allocated_storage
  storage_type          = "gp3"
  storage_encrypted     = true
  kms_key_id            = aws_kms_key.rds.arn

  db_name = "assetmgr"

  # Master credential lives only in Secrets Manager, managed by RDS.
  username                      = "assetmgr_admin"
  manage_master_user_password   = true
  master_user_secret_kms_key_id = var.master_secret_kms_key_arn

  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [var.db_sg_id]
  publicly_accessible    = false
  multi_az               = var.multi_az

  parameter_group_name = aws_db_parameter_group.this.name

  backup_retention_period   = var.backup_retention_days
  delete_automated_backups  = false
  deletion_protection       = true
  final_snapshot_identifier = "${var.name_prefix}-postgres-final"
  copy_tags_to_snapshot     = true

  performance_insights_enabled    = true
  performance_insights_kms_key_id = aws_kms_key.rds.arn

  monitoring_interval = 60
  monitoring_role_arn = aws_iam_role.monitoring.arn

  auto_minor_version_upgrade = true
  apply_immediately          = false

  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]

  tags = merge(var.tags, { Name = "${var.name_prefix}-postgres" })
}
