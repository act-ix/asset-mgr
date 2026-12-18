# GitHub OIDC federation (P1-09, CI-412 / D§16). CI authenticates via
# OIDC -> STS only; no AWS keys in GitHub Secrets, ever. Two roles:
#   gha-app-push    — ECR push + ECS service update + PassRole (task roles only)
#   gha-infra-apply — Terraform plan/apply, bounded by a permissions
#                     boundary that denies IAM user/access-key creation.
# Trust is scoped to the exact repo and branch claims.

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
  # GitHub's OIDC sub claim for branch-scoped workflow runs. Tokens may
  # carry either the classic form or the ID-annotated immutable form
  # (repo:org@id/repo@id:...), so trust both exact values — no wildcards.
  # Jobs bound to a GitHub Environment present `environment:<name>` subs
  # instead of the ref form (the infra-cd apply job runs in one), so those
  # exact values are trusted too.
  repos = compact([var.github_repo, var.github_repo_immutable != "" ? var.github_repo_immutable : ""])
  branch_subs = concat(
    [for r in local.repos : "repo:${r}:ref:refs/heads/${var.deploy_branch}"],
    flatten([for r in local.repos : [for e in var.deploy_environments : "repo:${r}:environment:${e}"]]),
  )
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]

  # AWS validates GitHub's cert chain against trusted CAs since 2023; the
  # thumbprint is retained as a harmless fallback pin.
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]

  # One provider per account, trusted by every repo's deploy roles, so its cost is account-wide.
  tags = merge(var.tags, {
    FinOps      = "AccountWide"
    Environment = "Development+Test+Staging+Production"
    Name        = "token.actions.githubusercontent.com"
  })
}

data "aws_iam_policy_document" "assume_from_branch" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.branch_subs
    }
  }
}

# ---- Permissions boundary (denies IAM credential minting) ------------------------

data "aws_iam_policy_document" "boundary" {
  # Boundary = ceiling: allow everything except minting long-lived
  # credentials or humans; the roles' attached policies narrow from here.
  # A permissions boundary grants nothing by itself — effective permissions
  # are the intersection with each role's attached policies.
  #checkov:skip=CKV_AWS_109:Permissions boundary — the explicit Deny is the control; Allow * is the ceiling narrowed by attached policies
  #checkov:skip=CKV_AWS_111:Permissions boundary — the explicit Deny is the control
  #checkov:skip=CKV_AWS_356:Permissions boundary — the explicit Deny is the control
  #checkov:skip=CKV_AWS_1:Boundary policies are ceilings, not grants — intersection semantics (D§16)
  #checkov:skip=CKV_AWS_49:Boundary policies are ceilings, not grants — intersection semantics (D§16)
  #checkov:skip=CKV_AWS_107:Boundary denies credential minting; exposure actions are constrained by role policies
  #checkov:skip=CKV_AWS_108:Boundary is not a grant; role policies scope data access
  #checkov:skip=CKV_AWS_110:Boundary explicitly denies the escalation paths (user/key/login-profile creation, boundary removal)
  #checkov:skip=CKV2_AWS_40:Boundary is not a grant; roles get scoped IAM actions only
  statement {
    sid       = "Ceiling"
    effect    = "Allow"
    actions   = ["*"]
    resources = ["*"]
  }

  statement {
    sid    = "DenyCredentialMinting"
    effect = "Deny"

    actions = [
      "iam:CreateUser",
      "iam:CreateAccessKey",
      "iam:CreateLoginProfile",
      "iam:UpdateLoginProfile",
      "iam:UploadSSHPublicKey",
      "iam:CreateServiceSpecificCredential",
      "iam:DeleteUserPermissionsBoundary",
      "iam:DeleteRolePermissionsBoundary",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "boundary" {
  name   = "${var.name_prefix}-gha-boundary"
  policy = data.aws_iam_policy_document.boundary.json

  tags = merge(var.tags, { Name = "${var.name_prefix}-gha-boundary" })
}

# ---- gha-app-push -----------------------------------------------------------------

data "aws_iam_policy_document" "app_push" {
  statement {
    sid       = "EcrAuth"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:CompleteLayerUpload",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
      "ecr:DescribeImages",
    ]
    resources = ["arn:aws:ecr:${local.region}:${local.account_id}:repository/${var.name_prefix}*"]
  }

  statement {
    sid = "EcsDeploy"
    actions = [
      "ecs:UpdateService",
      "ecs:DescribeServices",
      "ecs:DescribeTaskDefinition",
      "ecs:RegisterTaskDefinition",
      "ecs:DeregisterTaskDefinition",
    ]
    resources = ["*"]

    condition {
      test     = "ArnLikeIfExists"
      variable = "ecs:cluster"
      values   = ["arn:aws:ecs:${local.region}:${local.account_id}:cluster/${var.name_prefix}-*"]
    }
  }

  statement {
    # Weekly ClamAV definitions rebuild (P5-02, NFR-224): the scanner-image
    # workflow pushes a fresh image and points the scanner function at it.
    # Code update only — configuration/creation stays Terraform-owned.
    sid = "ScannerCodeUpdate"
    actions = [
      "lambda:UpdateFunctionCode",
      "lambda:GetFunction",
      # Read-only; required by `aws lambda wait function-updated` in the
      # scanner-image workflow's post-update verification step.
      "lambda:GetFunctionConfiguration",
    ]
    # name_prefix is project-level ("asset-mgr"); the wildcard covers the
    # per-env function names (asset-mgr-dev-, asset-mgr-prod-…), matching
    # the EcrPush statement's scoping approach.
    resources = ["arn:aws:lambda:${local.region}:${local.account_id}:function:${var.name_prefix}-*-clamav-scanner"]
  }

  statement {
    sid     = "PassTaskRolesOnly"
    actions = ["iam:PassRole"]
    resources = [
      "arn:aws:iam::${local.account_id}:role/${var.name_prefix}-*-task",
      "arn:aws:iam::${local.account_id}:role/${var.name_prefix}-*-execution",
    ]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "app_push" {
  name                 = "gha-app-push"
  assume_role_policy   = data.aws_iam_policy_document.assume_from_branch.json
  permissions_boundary = aws_iam_policy.boundary.arn
  max_session_duration = 3600

  tags = merge(var.tags, { Name = "gha-app-push" })
}

resource "aws_iam_role_policy" "app_push" {
  name   = "app-push"
  role   = aws_iam_role.app_push.id
  policy = data.aws_iam_policy_document.app_push.json
}

# ---- gha-infra-apply --------------------------------------------------------------

data "aws_iam_policy_document" "infra_apply" {
  # Terraform manages many service families; the boundary (not this list)
  # is the credential-minting control. Scope: the services this project
  # deploys, plus state access.
  #checkov:skip=CKV_AWS_109:Deploy role for Terraform — bounded by the permissions boundary; service set reviewed at P10-01
  #checkov:skip=CKV_AWS_111:Deploy role for Terraform — bounded by the permissions boundary
  #checkov:skip=CKV_AWS_356:Deploy role for Terraform — bounded by the permissions boundary
  #checkov:skip=CKV_AWS_107:secretsmanager/kms are project services Terraform manages; boundary denies credential minting (CI-412)
  #checkov:skip=CKV_AWS_108:s3 scope is required for TF-managed buckets; state access is a separate scoped statement
  #checkov:skip=CKV_AWS_110:iam:PutRolePolicy et al. are required for TF-managed roles; boundary blocks user/key escalation paths
  statement {
    sid = "InfraServices"
    actions = [
      "ec2:*",
      "elasticloadbalancing:*",
      "rds:*",
      "s3:*",
      "kms:*",
      "secretsmanager:*",
      "logs:*",
      "cloudwatch:*",
      "sns:*",
      "ecs:*",
      "ecr:*",
      "iam:Get*",
      "iam:List*",
      "iam:CreateRole",
      "iam:DeleteRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:PutRolePolicy",
      "iam:DeleteRolePolicy",
      "iam:AttachRolePolicy",
      "iam:DetachRolePolicy",
      "iam:CreatePolicy",
      "iam:CreatePolicyVersion",
      "iam:DeletePolicy",
      "iam:DeletePolicyVersion",
      "iam:TagPolicy",
      "iam:CreateInstanceProfile",
      "iam:DeleteInstanceProfile",
      "iam:AddRoleToInstanceProfile",
      "iam:RemoveRoleFromInstanceProfile",
      "iam:TagInstanceProfile",
      "iam:UntagInstanceProfile",
      "iam:PassRole",
      "iam:CreateServiceLinkedRole",
      "route53:*",
      "acm:*",
      "dynamodb:*",
      "application-autoscaling:*",
      "lambda:*",
      "events:*",
      "scheduler:*",
      "ses:*",
      "sts:GetCallerIdentity",
      "servicequotas:GetServiceQuota", # preflight headroom check (D§17.2)
      "tag:ListRequiredTags",          # provider tag_policy_compliance check at plan
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role" "infra_apply" {
  name                 = "gha-infra-apply"
  assume_role_policy   = data.aws_iam_policy_document.assume_from_branch.json
  permissions_boundary = aws_iam_policy.boundary.arn
  max_session_duration = 3600

  tags = merge(var.tags, { Name = "gha-infra-apply" })
}

resource "aws_iam_role_policy" "infra_apply" {
  name   = "infra-apply"
  role   = aws_iam_role.infra_apply.id
  policy = data.aws_iam_policy_document.infra_apply.json
}

data "aws_iam_policy_document" "state_access" {
  statement {
    sid       = "StateBucket"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:ListBucket", "s3:DeleteObject"]
    resources = [var.state_bucket_arn, "${var.state_bucket_arn}/*"]
  }

  statement {
    sid       = "LockTable"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [var.lock_table_arn]
  }
}

resource "aws_iam_role_policy" "infra_state" {
  name   = "tf-state-access"
  role   = aws_iam_role.infra_apply.id
  policy = data.aws_iam_policy_document.state_access.json
}
