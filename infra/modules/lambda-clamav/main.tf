# ClamAV scanner Lambda (P5-02, FR-123, D§12/§16 `lambda-clamav`).
# Container-image Lambda triggered by S3 ObjectCreated on `attachments/`;
# verifies magic bytes against the declared content type, runs ClamAV, tags
# the object `scan=clean` or moves it to `quarantine/` tagged
# `scan=infected|failed`. No VPC/DB access by design — the app's 5-minute
# sweep (P5-03) reads the tags. Definitions refresh via the weekly image
# rebuild (NFR-224, scanner-image.yml), which updates the function code
# directly — hence `ignore_changes` on `image_uri`.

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
  function_name = "${var.name_prefix}-clamav-scanner"
  # Constructed (not referenced) so the ECR pull policy has no cycle with
  # the conditionally-created function.
  function_arn = "arn:aws:lambda:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:function:${local.function_name}"
  create       = var.image_tag != "" ? 1 : 0
}

# ---- ECR repository ---------------------------------------------------------------

resource "aws_ecr_repository" "scanner" {
  name                 = "${var.name_prefix}-clamav-scanner"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
  }

  tags = var.tags
}

resource "aws_ecr_lifecycle_policy" "scanner" {
  repository = aws_ecr_repository.scanner.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      # Weekly rebuilds: ~7 months of history so the tag recorded in
      # tfvars stays pullable long after it was pinned.
      description = "Keep last 30 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 30
      }
      action = { type = "expire" }
    }]
  })
}

# Lambda pulls the image as the Lambda service principal, not the function
# role — same-account pulls need this repository policy.
data "aws_iam_policy_document" "ecr_pull" {
  statement {
    sid     = "LambdaImagePull"
    actions = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "aws:sourceArn"
      values   = [local.function_arn]
    }
  }
}

resource "aws_ecr_repository_policy" "scanner" {
  repository = aws_ecr_repository.scanner.name
  policy     = data.aws_iam_policy_document.ecr_pull.json
}

# ---- Function role ----------------------------------------------------------------

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# The role name must match the `${name_prefix}-clamav-scanner*` exception in
# the bucket policy's DenyQuarantineRead (attachments-bucket module, P1-08).
resource "aws_iam_role" "scanner" {
  name               = local.function_name
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

data "aws_iam_policy_document" "scanner" {
  # Read + verdict-tag + remove scanned uploads.
  statement {
    sid = "AttachmentsScan"
    actions = [
      "s3:GetObject",
      "s3:GetObjectTagging",
      "s3:PutObjectTagging",
      "s3:DeleteObject",
    ]
    resources = ["${var.bucket_arn}/attachments/*"]
  }

  # Quarantine copies carry the verdict tag (D§12 step 4, FR-123).
  statement {
    sid = "QuarantineWrite"
    actions = [
      "s3:PutObject",
      "s3:PutObjectTagging",
    ]
    resources = ["${var.bucket_arn}/quarantine/*"]
  }

  statement {
    sid       = "BucketKms"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.scanner.arn}:*"]
  }
}

resource "aws_iam_role_policy" "scanner" {
  name   = "scanner"
  role   = aws_iam_role.scanner.id
  policy = data.aws_iam_policy_document.scanner.json
}

resource "aws_cloudwatch_log_group" "scanner" {
  # checkov:skip=CKV_AWS_158:Scanner operational logs (key-UUID lines only, never content/filenames); CloudWatch-managed encryption suffices per D§18 scope
  # checkov:skip=CKV_AWS_338:Operational scanner logs, 90 d suffices — the 1-yr requirement is the audit group's (NFR-206, P1-10), which this is not
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# ---- Function + S3 trigger --------------------------------------------------------

resource "aws_lambda_function" "scanner" {
  # checkov:skip=CKV_AWS_117:No VPC by design (D§12) — the Lambda touches only S3; no DB/VPC access
  # checkov:skip=CKV_AWS_116:No DLQ — S3 event delivery retries; verdicts are re-derivable by re-tagging (P5-03 sweep tolerates missing tags as PENDING)
  # checkov:skip=CKV_AWS_115:No reserved concurrency — low-volume async scans; account pool suffices
  # checkov:skip=CKV_AWS_272:Code signing N/A for container-image functions — image provenance via ECR scan-on-push + immutable tags
  # checkov:skip=CKV_AWS_50:X-Ray tracing out of D§18 observability scope
  count = local.create

  function_name = local.function_name
  role          = aws_iam_role.scanner.arn
  package_type  = "Image"
  image_uri     = "${aws_ecr_repository.scanner.repository_url}:${var.image_tag}"

  # D§12: ~2 GB — ClamAV definitions load per scan; 25 MB max object.
  memory_size = 2048
  timeout     = 300

  tags = var.tags

  depends_on = [aws_iam_role_policy.scanner, aws_cloudwatch_log_group.scanner]

  lifecycle {
    # The weekly definitions rebuild (scanner-image.yml) updates the image
    # via update-function-code; Terraform must not fight it. The tfvars tag
    # only matters at create time.
    ignore_changes = [image_uri]
  }
}

resource "aws_lambda_permission" "s3_invoke" {
  count = local.create

  statement_id   = "AllowS3Invoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.scanner[0].function_name
  principal      = "s3.amazonaws.com"
  source_arn     = var.bucket_arn
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_bucket_notification" "scan_on_create" {
  count = local.create

  bucket = var.bucket_id

  lambda_function {
    lambda_function_arn = aws_lambda_function.scanner[0].arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "attachments/"
  }

  depends_on = [aws_lambda_permission.s3_invoke]
}
