# Attachments bucket (P1-08, INF-307 / NFR-207 / D§12): private, SSE-KMS
# CMK, versioned, TLS-only, lifecycle to IA at 90 d, noncurrent-version
# expiration at 30 d (NFR-207 purge) + expired-delete-marker cleanup,
# quarantine/ prefix denied to readers other than the ClamAV scanner path.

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

locals {
  bucket_name = "${var.name_prefix}-attachments-${data.aws_caller_identity.current.account_id}"
}

data "aws_iam_policy_document" "bucket_key" {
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

resource "aws_kms_key" "attachments" {
  description         = "${var.name_prefix} attachments bucket encryption"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.bucket_key.json

  tags = merge(var.tags, { Name = "${var.name_prefix}-attachments" })
}

resource "aws_kms_alias" "attachments" {
  name          = "alias/${var.name_prefix}-attachments"
  target_key_id = aws_kms_key.attachments.key_id
}

resource "aws_s3_bucket" "this" {
  #checkov:skip=CKV_AWS_144:Cross-region replication out of INF-307 scope (single-region deployment, DEC posture)
  #checkov:skip=CKV2_AWS_62:Event notification lives in the lambda-clamav module (P5-02) — checkov can't see it cross-module
  #checkov:skip=CKV_AWS_18:Server access logging not in INF-307 spec; object-level auditing via app audit log (FR-181)
  bucket = local.bucket_name

  tags = var.tags
}

resource "aws_s3_bucket_versioning" "this" {
  bucket = aws_s3_bucket.this.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.attachments.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    id     = "ia-at-90d"
    status = "Enabled"

    filter {}

    transition {
      days          = var.ia_transition_days
      storage_class = "STANDARD_IA"
    }
  }

  rule {
    # NFR-207: deleted attachments purge from the versioned bucket within
    # the retention window; delete markers are cleaned up once expired.
    id     = "noncurrent-purge-30d"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_expiration_days
    }

    expiration {
      expired_object_delete_marker = true
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.this]
}

data "aws_iam_policy_document" "bucket_policy" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]

    resources = [
      aws_s3_bucket.this.arn,
      "${aws_s3_bucket.this.arn}/*",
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

  # Quarantine prefix: uploads land here until the ClamAV scan clears them
  # (D§12). Nothing may read quarantined objects except the scanner role,
  # which is granted by name when P7 creates it.
  statement {
    sid       = "DenyQuarantineRead"
    effect    = "Deny"
    actions   = ["s3:GetObject", "s3:GetObjectVersion"]
    resources = ["${aws_s3_bucket.this.arn}/quarantine/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "StringNotLike"
      variable = "aws:PrincipalArn"
      values   = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.name_prefix}-clamav-scanner*"]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket_policy.json

  depends_on = [aws_s3_bucket_public_access_block.this]
}
