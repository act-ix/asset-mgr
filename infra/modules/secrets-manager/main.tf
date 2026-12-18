# Secrets module (P1-06, NFR-204 / D§13). Creates the KMS CMK and the
# Secrets Manager entries the app consumes by ARN. Every entry is an empty
# shell whose value arrives at runtime (setup wizard / System Settings,
# FR-180/183) — Terraform never generates, stores, or reads a secret value.
#
# The DB master credential is intentionally NOT created here: RDS manages
# it natively in Secrets Manager (`manage_master_user_password`, P1-05),
# so no credential material ever exists in Terraform code, plan, or state.
# (Amends the P1-06 task row's `random_password` approach — stakeholder
# approved 2026-07-17.)

terraform {
  required_version = ">= 1.12"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# ---- KMS CMK for app secrets (D§14: Secrets Manager (KMS), CMK) -----------------

data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "secrets_key" {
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

resource "aws_kms_key" "secrets" {
  description         = "${var.name_prefix} Secrets Manager encryption"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.secrets_key.json

  tags = merge(var.tags, { Name = "${replace(var.name_prefix, "/", "-")}-secrets" })
}

resource "aws_kms_alias" "secrets" {
  name          = "alias/${replace(var.name_prefix, "/", "-")}-secrets"
  target_key_id = aws_kms_key.secrets.key_id
}

# ---- Empty shells (values arrive via wizard / System Settings, never TF) --------

locals {
  shell_secrets = {
    "session-secret"        = "Express session signing secret (set by setup wizard, FR-183)"
    "oidc-google"           = "Google OIDC client secret (FR-180 #6)"
    "oidc-microsoft"        = "Microsoft Entra OIDC client secret (FR-180 #6)"
    "ai-openai"             = "OpenAI API key (FR-180 #1)"
    "ai-anthropic"          = "Anthropic API key (FR-180 #1)"
    "ai-gemini"             = "Gemini API key (FR-180 #1)"
    "workspace-service-key" = "Google Workspace service-account JSON key (FR-130)"
    "log-destination"       = "Log export destination credentials — SMB password / S3 keys (FR-182)"
    "db-roles"              = "PostgreSQL app_migrate/app_runtime role passwords — generated and written by the container entrypoint on first boot (P2-03, D§8)"
  }
}

resource "aws_secretsmanager_secret" "shell" {
  for_each = local.shell_secrets

  #checkov:skip=CKV2_AWS_57:Values are user-supplied via System Settings (FR-180); rotation is an app/human concern, not Terraform's
  name                    = "${var.name_prefix}/${each.key}"
  description             = "${each.value}. Created empty by Terraform; value set at runtime."
  kms_key_id              = aws_kms_key.secrets.arn
  recovery_window_in_days = var.recovery_window_days

  tags = var.tags
}
