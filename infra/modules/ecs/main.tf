# ECS module (P1-07, INF-303/306, D§15.3/16). Fargate cluster + service
# behind the P1-04 target group. Secrets are injected by ARN only (D§13);
# task/execution roles are least-privilege (NFR-205). ECS Exec is enabled
# and IAM-gated. The app log group (/ecs/asset-mgmt/app, D§18) is created
# here because the awslogs driver requires it; P1-10 consumes it for
# metric filters/alarms and adds the audit group.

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
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  region     = data.aws_region.current.region
}

# ---- ECR repository ---------------------------------------------------------------

resource "aws_ecr_repository" "app" {
  name                 = "${var.name_prefix}-app"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
  }

  tags = var.tags
}

resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 20 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}

# ---- App log group (D§18: /ecs/asset-mgmt/app; retention app-managed) --------------

data "aws_iam_policy_document" "logs_key" {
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
      identifiers = ["arn:aws:iam::${local.account_id}:root"]
    }
  }

  statement {
    sid    = "CloudWatchLogsUse"
    effect = "Allow"

    actions = [
      "kms:Encrypt",
      "kms:Decrypt",
      "kms:ReEncrypt*",
      "kms:GenerateDataKey*",
      "kms:Describe*",
    ]
    resources = ["*"]

    principals {
      type        = "Service"
      identifiers = ["logs.${local.region}.amazonaws.com"]
    }

    condition {
      test     = "ArnLike"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:aws:logs:${local.region}:${local.account_id}:log-group:${var.log_prefix}/*"]
    }
  }
}

# D§14: CloudWatch Logs CMK. Shared by the /ecs/asset-mgmt/* groups
# (the P1-10 audit group reuses it via the logs_kms_key_arn output).
resource "aws_kms_key" "logs" {
  description         = "${var.name_prefix} ${var.log_prefix}/* log-group encryption"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.logs_key.json

  tags = merge(var.tags, { Name = "${var.name_prefix}-ecs-logs" })
}

resource "aws_kms_alias" "logs" {
  name          = "alias/${var.name_prefix}-ecs-logs"
  target_key_id = aws_kms_key.logs.key_id
}

resource "aws_cloudwatch_log_group" "app" {
  #checkov:skip=CKV_AWS_338:App-group retention is settings-driven, default 90 d (FR-182 #5); only the audit group is fixed at 1 yr (P1-10)
  name              = "${var.log_prefix}/app"
  retention_in_days = var.app_log_retention_days
  kms_key_id        = aws_kms_key.logs.arn

  lifecycle {
    # FR-182 #5: the application manages this group's retention at runtime.
    ignore_changes = [retention_in_days]
  }

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-logs" })
}

# ---- Cluster ------------------------------------------------------------------------

resource "aws_ecs_cluster" "this" {
  name = "${var.name_prefix}-cluster"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }

  tags = var.tags
}

# ---- Execution role (pull image, write logs, resolve injected secrets) --------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "${var.name_prefix}-app-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

data "aws_iam_policy_document" "execution" {
  statement {
    sid       = "EcrAuth"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "EcrPull"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:GetDownloadUrlForLayer",
      "ecr:BatchGetImage",
    ]
    resources = [aws_ecr_repository.app.arn]
  }

  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.app.arn}:*"]
  }

  statement {
    sid       = "ResolveInjectedSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [var.db_credentials_secret_arn]
  }

  statement {
    sid       = "DecryptInjectedSecrets"
    actions   = ["kms:Decrypt"]
    resources = [var.secrets_kms_key_arn]
  }
}

resource "aws_iam_role_policy" "execution" {
  name   = "execution"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution.json
}

# ---- Task role (runtime permissions — least privilege, INF-306) ---------------------

resource "aws_iam_role" "task" {
  name               = "${var.name_prefix}-app-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

# Runtime task-role policy (D§16): rendered from runtime-policy.json.tftpl —
# the SAME template the setup wizard's completion page populates with the
# run's actual ARNs (FR-183 #8), so the IaC-applied and page-generated
# policies cannot drift. A parity test in the app repo
# (app/src/setup/policy-generator.spec.ts) fails CI if the bundled copy and
# this file diverge. Change them together or not at all (AGENTS §8).
#
# Statement notes (formerly inline HCL comments):
# - Attachments bucket prefix-scoped: app reads/writes its own object
#   prefixes only — no bucket-wide or account-wide S3.
# - Secrets: ARN-prefix-scoped read/put (D§13) + the RDS-managed credential.
# - SES send / ssmmessages / PutMetricData accept no resource-level
#   scoping; PutMetricData is namespace-conditioned (NFR-226).
# - Log-group provisioning scoped to the design prefix (FR-183);
#   log-export read per FR-182/NFR-227.
locals {
  runtime_policy = jsondecode(templatefile("${path.module}/runtime-policy.json.tftpl", {
    attachments_bucket_arn    = var.attachments_bucket_arn
    attachments_kms_key_arn   = var.attachments_kms_key_arn
    secret_arn_prefix         = var.secret_arn_prefix
    db_credentials_secret_arn = var.db_credentials_secret_arn
    secrets_kms_key_arn       = var.secrets_kms_key_arn
    region                    = local.region
    account_id                = local.account_id
    log_prefix                = var.log_prefix
  }))

  # Automatic-setup temporary elevation (D§13a/§16): sts:AssumeRole on the
  # administrator-supplied setup role only — present only while that role
  # ARN is configured; removed (re-apply with null) after setup completes.
  setup_assume_statement = var.setup_role_arn == null ? [] : [{
    Sid      = "AutomaticSetupAssumeRole"
    Effect   = "Allow"
    Action   = ["sts:AssumeRole"]
    Resource = [var.setup_role_arn]
  }]
}

resource "aws_iam_role_policy" "task" {
  #checkov:skip=CKV_AWS_355:SES send / ssmmessages / PutMetricData accept no resource-level scoping; everything else is ARN-scoped
  #checkov:skip=CKV_AWS_290:PutSecretValue is prefix-scoped (D§13 System Settings write-back); no unscoped write access
  name = "runtime"
  role = aws_iam_role.task.id
  policy = jsonencode({
    Version   = local.runtime_policy.Version
    Statement = concat(local.runtime_policy.Statement, local.setup_assume_statement)
  })
}

# ---- Task definition ------------------------------------------------------------------

resource "aws_ecs_task_definition" "app" {
  family                   = "${var.name_prefix}-app"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "app"
      image     = var.image
      essential = true

      portMappings = [{
        containerPort = var.app_port
        protocol      = "tcp"
      }]

      # Non-secret configuration; secret values are injected by ARN below
      # or read at runtime via the task role (D§13).
      environment = [
        { name = "NODE_ENV", value = "production" },
        # Fargate does not inject AWS_REGION; the SDK v3 client in the boot
        # entrypoint (P2-03 db-roles secret) needs it for region resolution.
        { name = "AWS_REGION", value = local.region },
        { name = "PORT", value = tostring(var.app_port) },
        { name = "DB_HOST", value = var.db_host },
        { name = "DB_PORT", value = tostring(var.db_port) },
        { name = "DB_NAME", value = var.db_name },
        { name = "SECRETS_PREFIX", value = var.secrets_prefix },
        # Canonical origin for OIDC redirect URIs and CSRF Origin checks (D§7.1/7.4).
        { name = "APP_ORIGIN", value = var.app_origin },
        # Attachments bucket for presigned uploads/downloads (FR-122, D§12).
        { name = "ATTACHMENTS_BUCKET", value = var.attachments_bucket_name },
        # Digest sender identity (FR-143, D§10 step 3) — non-secret.
        { name = "NOTIFY_FROM_EMAIL", value = var.notify_from_email },
        # Log-group prefix (D§18, stakeholder CR 2026-07-23): the app derives
        # its group names (`${prefix}/app`, `${prefix}/audit`) from this so
        # provisioning/export address the same family the awslogs driver and
        # the task-role policy are scoped to.
        { name = "LOG_GROUP_PREFIX", value = var.log_prefix },
      ]

      secrets = [
        {
          # JSON {username,password} resolved by ECS at task start (D§13).
          name      = "DB_CREDENTIALS_JSON"
          valueFrom = var.db_credentials_secret_arn
        }
      ]

      readonlyRootFilesystem = true

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.app.name
          awslogs-region        = local.region
          awslogs-stream-prefix = "app"
        }
      }

      healthCheck = {
        command  = ["CMD", "/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:${var.app_port}/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
        interval = 30
        timeout  = 5
        retries  = 3
        # Boot now includes role bootstrap + prisma migrate deploy (P2-03);
        # give migrations headroom before health checks count against the task.
        startPeriod = 60
      }
    }
  ])

  tags = var.tags
}

# ---- Service -----------------------------------------------------------------------------

resource "aws_ecs_service" "app" {
  name            = "${var.name_prefix}-app"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  enable_execute_command = true

  # Fargate task compute is billed against the *task's* tags, not the
  # service's — without propagation the project's largest single line item
  # (~$0.60/day) is invisible to the `Project = asset-mgr` cost filter.
  # (Phase 4 Cost Report finding; stakeholder-approved CR 2026-07-21.)
  propagate_tags = "SERVICE"

  network_configuration {
    subnets          = var.app_subnet_ids
    security_groups  = [var.app_sg_id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = var.target_group_arn
    container_name   = "app"
    container_port   = var.app_port
  }

  wait_for_steady_state = true

  tags = var.tags
}
