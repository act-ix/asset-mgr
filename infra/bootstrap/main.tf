# Terraform state backend (P1-01, IAC-401): S3 bucket (SSE-KMS CMK,
# versioned, TLS-only, private) + DynamoDB lock table. Tag via provider
# default_tags (IAC-402).

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = var.project
      FinOps      = var.project
      Environment = "Development+Production"
      Component   = "ci"
      Owner       = "brian@metacogni.com"
      ManagedBy   = "Terraform"
      Repository  = "github.com/act-ix/asset-mgr"
      DeployedBy  = "manual:terraform apply in infra/bootstrap"
      Stack       = "bootstrap"
    }
  }

  ignore_tags {
    keys = ["CreatedBy", "CreatedAt"]
  }

  tag_policy_compliance = "error"
}

data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.project}-tfstate-${data.aws_caller_identity.current.account_id}"
}

data "aws_iam_policy_document" "tfstate_key" {
  # Explicit key policy (CKV2_AWS_64): account root retains full control;
  # grants to principals flow through IAM as usual.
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

resource "aws_kms_key" "tfstate" {
  description         = "SSE-KMS key for the Terraform state bucket"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.tfstate_key.json

  tags = { Name = "${var.project}-tfstate" }
}

resource "aws_kms_alias" "tfstate" {
  name          = "alias/${var.project}-tfstate"
  target_key_id = aws_kms_key.tfstate.key_id
}

resource "aws_s3_bucket" "tfstate" {
  #checkov:skip=CKV_AWS_144:Cross-region replication is overkill for a dev-scale state bucket; versioning + KMS cover recovery
  #checkov:skip=CKV2_AWS_62:No consumer for state-bucket event notifications
  #checkov:skip=CKV_AWS_18:Access logging would require a second (itself unlogged) bucket; state access is auditable via CloudTrail if needed
  bucket = local.bucket_name

  tags = { Name = local.bucket_name }
}

resource "aws_s3_bucket_lifecycle_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.tfstate]
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.tfstate.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

data "aws_iam_policy_document" "tfstate_tls_only" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]

    resources = [
      aws_s3_bucket.tfstate.arn,
      "${aws_s3_bucket.tfstate.arn}/*",
    ]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  policy = data.aws_iam_policy_document.tfstate_tls_only.json

  depends_on = [aws_s3_bucket_public_access_block.tfstate]
}

# GitHub OIDC federation is account-global (one provider, one role pair
# shared by all envs), so it lives here rather than in envs/* (P1-09).
module "github_oidc" {
  source = "../modules/iam-github-oidc"
  tags   = { Component = "ci" }

  github_repo = "act-ix/asset-mgr"

  # GitHub issues ID-annotated sub claims for this repo (verified via
  # /actions/oidc/customization/sub on 2026-07-17).
  github_repo_immutable = "act-ix@1489259/asset-mgr@1303594825"
  deploy_branch         = "main"
  name_prefix           = var.project
  state_bucket_arn      = aws_s3_bucket.tfstate.arn
  lock_table_arn        = aws_dynamodb_table.tf_lock.arn
}

# SES sending identity is likewise account-global (one avroassets.com
# domain identity shared by dev and prod; sender no-reply@avroassets.com —
# FR-143, stakeholder decisions 2026-07-17/2026-07-22). DKIM + MAIL FROM
# records land in the in-account hosted zone; verification is automatic.
module "ses" {
  source = "../modules/ses"
  tags   = { Component = "email" }

  domain         = "avroassets.com"
  hosted_zone_id = "Z0694811WPAM4YV8TQ17"
}

resource "aws_dynamodb_table" "tf_lock" {
  #checkov:skip=CKV_AWS_119:Lock table stores only opaque lock IDs — no sensitive data; AWS-owned SSE is sufficient
  name         = "${var.project}-tf-lock"
  billing_mode = "PAY_PER_REQUEST"
  tags         = { Name = "${var.project}-tf-lock" }
  hash_key     = "LockID"

  attribute {
    name = "LockID"
    type = "S"
  }

  server_side_encryption {
    enabled = true
  }

  point_in_time_recovery {
    enabled = true
  }
}
