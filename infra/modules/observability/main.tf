# Observability module (P1-10, NFR-222/225/226, FR-182/183, D§16/18).
# Audit log group (fixed 1 yr — never settings-driven, FR-182 #5), SNS
# alarm topic, D§18 alarm set, metric filters for job failures and app
# error rate, one dashboard, and the FR-183 setup-token secret.

terraform {
  required_version = ">= 1.12"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

data "aws_region" "current" {}

# ---- Audit log group: fixed 1-year retention (NFR-206, FR-182 #5) ----------------

resource "aws_cloudwatch_log_group" "audit" {
  # The 365-day retention is a hard requirement (audit group is never
  # settings-driven); no ignore_changes here — drift must be corrected.
  name              = "${var.log_prefix}/audit"
  retention_in_days = 365
  kms_key_id        = var.logs_kms_key_arn

  tags = merge(var.tags, { Name = "${var.name_prefix}-audit-logs" })
}

# ---- Setup-token secret (FR-183, D§16) --------------------------------------------

# One-time bootstrap gate for the setup wizard — not a login credential
# (D§13a). Generated at apply, surfaced for the runbook via `terraform
# output -raw setup_token` (sensitive), deleted by the app at setup
# completion.
resource "random_password" "setup_token" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "setup_token" {
  #checkov:skip=CKV2_AWS_57:One-time bootstrap token, deleted by the app at setup completion — rotation does not apply
  name                    = "${var.secrets_prefix}/setup-token"
  description             = "One-time setup-wizard token (FR-183). Deleted by the app when setup completes."
  kms_key_id              = var.secrets_kms_key_arn
  recovery_window_in_days = 0

  tags = var.tags
}

resource "aws_secretsmanager_secret_version" "setup_token" {
  secret_id     = aws_secretsmanager_secret.setup_token.id
  secret_string = random_password.setup_token.result
}

# ---- SNS alarm topic ----------------------------------------------------------------

resource "aws_sns_topic" "alarms" {
  name              = "${var.name_prefix}-alarms"
  kms_master_key_id = "alias/aws/sns"

  tags = var.tags
}

resource "aws_sns_topic_subscription" "email" {
  count = var.alarm_email == "" ? 0 : 1

  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarm_actions = [aws_sns_topic.alarms.arn]
}

# ---- Metric filters (D§18) ----------------------------------------------------------

# pino numeric levels: error=50, fatal=60.
resource "aws_cloudwatch_log_metric_filter" "app_errors" {
  name           = "${var.name_prefix}-app-errors"
  log_group_name = var.app_log_group_name
  pattern        = "{ $.level >= 50 }"

  metric_transformation {
    name          = "AppErrorCount"
    namespace     = "AssetMgr"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_log_metric_filter" "job_failures" {
  for_each = toset(["notification_job_failed", "workspace_sync_failed", "log_export_failed"])

  name           = "${var.name_prefix}-${replace(each.key, "_", "-")}"
  log_group_name = var.app_log_group_name
  pattern        = "{ $.event = \"${each.key}\" }"

  metric_transformation {
    name          = each.key
    namespace     = "AssetMgr"
    value         = "1"
    default_value = "0"
  }
}

# ---- Alarms (D§18) -------------------------------------------------------------------

# ALB 5xx rate > 5% over 5 min (metric math: 5xx / requests).
resource "aws_cloudwatch_metric_alarm" "alb_5xx_rate" {
  alarm_name          = "${var.name_prefix}-alb-5xx-rate"
  alarm_description   = "ALB 5xx rate > 5% over 5 min (D§18)"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 5
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  metric_query {
    id          = "rate"
    expression  = "IF(requests > 0, 100 * errors / requests, 0)"
    label       = "5xx rate %"
    return_data = true
  }

  metric_query {
    id = "errors"

    metric {
      metric_name = "HTTPCode_ELB_5XX_Count"
      namespace   = "AWS/ApplicationELB"
      period      = 300
      stat        = "Sum"

      dimensions = {
        LoadBalancer = var.alb_arn_suffix
      }
    }
  }

  metric_query {
    id = "requests"

    metric {
      metric_name = "RequestCount"
      namespace   = "AWS/ApplicationELB"
      period      = 300
      stat        = "Sum"

      dimensions = {
        LoadBalancer = var.alb_arn_suffix
      }
    }
  }

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "unhealthy_targets" {
  alarm_name          = "${var.name_prefix}-unhealthy-targets"
  alarm_description   = "Any unhealthy target behind the ALB (D§18)"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 2
  period              = 60
  threshold           = 1
  metric_name         = "UnHealthyHostCount"
  namespace           = "AWS/ApplicationELB"
  statistic           = "Maximum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  dimensions = {
    LoadBalancer = var.alb_arn_suffix
    TargetGroup  = var.target_group_arn_suffix
  }

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "ecs_running_count" {
  alarm_name          = "${var.name_prefix}-ecs-running-below-desired"
  alarm_description   = "ECS running task count below desired (D§18)"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 1
  period              = 60
  threshold           = var.desired_count
  metric_name         = "RunningTaskCount"
  namespace           = "ECS/ContainerInsights"
  statistic           = "Minimum"
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  dimensions = {
    ClusterName = var.ecs_cluster_name
    ServiceName = var.ecs_service_name
  }

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "rds_cpu" {
  alarm_name          = "${var.name_prefix}-rds-cpu"
  alarm_description   = "RDS CPU > 80% for 15 min (D§18)"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  period              = 300
  threshold           = 80
  metric_name         = "CPUUtilization"
  namespace           = "AWS/RDS"
  statistic           = "Average"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  dimensions = {
    DBInstanceIdentifier = var.rds_identifier
  }

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "rds_storage" {
  alarm_name          = "${var.name_prefix}-rds-free-storage"
  alarm_description   = "RDS free storage < 4 GB (D§18)"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 1
  period              = 300
  threshold           = 4 * 1024 * 1024 * 1024
  metric_name         = "FreeStorageSpace"
  namespace           = "AWS/RDS"
  statistic           = "Minimum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  dimensions = {
    DBInstanceIdentifier = var.rds_identifier
  }

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "app_error_rate" {
  alarm_name          = "${var.name_prefix}-app-error-rate"
  alarm_description   = "Application error/fatal log rate (NFR-225 #7)"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  period              = 300
  threshold           = 10
  metric_name         = "AppErrorCount"
  namespace           = "AssetMgr"
  statistic           = "Sum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "job_failures" {
  for_each = {
    notification_job_failed = 1 # any failure alerts
    workspace_sync_failed   = 3 # 3 consecutive (D§18)
    log_export_failed       = 3 # 3 consecutive (NFR-227 #4)
  }

  alarm_name          = "${var.name_prefix}-${replace(each.key, "_", "-")}"
  alarm_description   = "${each.key} (D§18)"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = each.value
  period              = 86400 # daily jobs — N consecutive failed days
  threshold           = 1
  metric_name         = each.key
  namespace           = "AssetMgr"
  statistic           = "Sum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  tags = var.tags
}

# ---- Dashboard (D§18) -----------------------------------------------------------------

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = "${var.name_prefix}-overview"

  dashboard_body = jsonencode({
    widgets = [
      {
        type = "metric", x = 0, y = 0, width = 12, height = 6
        properties = {
          title  = "ALB — requests / 5xx"
          region = data.aws_region.current.region
          stat   = "Sum"
          period = 300
          metrics = [
            ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", var.alb_arn_suffix],
            ["AWS/ApplicationELB", "HTTPCode_ELB_5XX_Count", "LoadBalancer", var.alb_arn_suffix],
            ["AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "LoadBalancer", var.alb_arn_suffix],
          ]
        }
      },
      {
        type = "metric", x = 12, y = 0, width = 12, height = 6
        properties = {
          title  = "ALB — target response time p95"
          region = data.aws_region.current.region
          period = 300
          metrics = [
            ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, { stat = "p95" }],
          ]
        }
      },
      {
        type = "metric", x = 0, y = 6, width = 12, height = 6
        properties = {
          title  = "App — EMF latency p95 by route group (NFR-226)"
          region = data.aws_region.current.region
          period = 300
          metrics = [
            ["AssetMgr", "RequestLatency", { stat = "p95" }],
          ]
        }
      },
      {
        type = "metric", x = 12, y = 6, width = 12, height = 6
        properties = {
          title  = "App — error/fatal count (NFR-225)"
          region = data.aws_region.current.region
          stat   = "Sum"
          period = 300
          metrics = [
            ["AssetMgr", "AppErrorCount"],
          ]
        }
      },
      {
        type = "metric", x = 0, y = 12, width = 12, height = 6
        properties = {
          title  = "ECS — CPU / memory utilization"
          region = data.aws_region.current.region
          stat   = "Average"
          period = 300
          metrics = [
            ["AWS/ECS", "CPUUtilization", "ClusterName", var.ecs_cluster_name, "ServiceName", var.ecs_service_name],
            ["AWS/ECS", "MemoryUtilization", "ClusterName", var.ecs_cluster_name, "ServiceName", var.ecs_service_name],
          ]
        }
      },
      {
        type = "metric", x = 12, y = 12, width = 12, height = 6
        properties = {
          title  = "RDS — connections / CPU / free storage"
          region = data.aws_region.current.region
          period = 300
          metrics = [
            ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", var.rds_identifier, { stat = "Average" }],
            ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", var.rds_identifier, { stat = "Average" }],
            ["AWS/RDS", "FreeStorageSpace", "DBInstanceIdentifier", var.rds_identifier, { stat = "Minimum", yAxis = "right" }],
          ]
        }
      },
    ]
  })
}
