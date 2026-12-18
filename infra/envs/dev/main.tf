# Dev environment root (P1-11, D§16). Env-differing values live in the
# locals block below rather than tfvars: the repo treats *.tfvars as
# secret-bearing (gitignored + write-guarded), so committed env config
# is expressed here — non-secret values only (NFR-204).

provider "aws" {
  region = var.region

  # IAC-402: every resource tagged via default_tags; Project is the
  # cost-allocation tag consumed by the FinOps ledger.
  default_tags {
    tags = {
      Project     = "asset-mgr"
      FinOps      = "asset-mgr"
      Environment = "Development"
      Owner       = "brian@metacogni.com"
      ManagedBy   = "Terraform"
      Repository  = "github.com/act-ix/asset-mgr"
      DeployedBy  = "github-actions/act-ix/asset-mgr"
    }
  }

  ignore_tags {
    keys = ["CreatedBy", "CreatedAt"]
  }

  tag_policy_compliance = "error"
}

variable "region" {
  description = "AWS region"
  type        = string
  default     = "us-east-1"
}

variable "app_image_tag" {
  description = "Image tag to deploy (git SHA; set by infra-cd with -var). The infra-cd pipeline resolves the currently-deployed tag for infra-only runs so applies never regress the image."
  type        = string
  default     = "p1-07-placeholder"
}

variable "setup_role_arn" {
  description = "Assumable role for automatic first-run setup (FR-183 #7, D§13a). Set with -var for the setup window; return to null and re-apply to revoke."
  type        = string
  default     = null
}

variable "scanner_image_tag" {
  description = "ClamAV scanner image tag (P5-02). Pinned here at create time only — weekly definition rebuilds update the function code directly (scanner-image.yml) and Terraform ignores image_uri drift. Empty = repo/role only, no function (bootstrap before the first image push)."
  type        = string
  default     = "defs-20260722-53f6df4-2"
}

variable "deployed_commit" {
  description = "Git commit being deployed"
  type        = string
  default     = "unknown"
}

module "network" {
  source = "../../modules/network"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-dev"
  azs         = ["${var.region}a", "${var.region}b"]

  # INF-301 as amended 2026-07-17: dev uses the self-managed fck-nat instance.
  nat_type = "instance"
}

module "security_groups" {
  source = "../../modules/security-groups"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-dev"
  vpc_id      = module.network.vpc_id

  # Dev has no interface endpoints (D§22 item 3), so no vpce-sg.
  create_vpce_sg = false
}

module "secrets" {
  source = "../../modules/secrets-manager"
  tags   = { Component = "security" }

  name_prefix = "asset-mgr/dev"

  # Dev: immediate deletion so environment teardown/recreate cycles work.
  recovery_window_days = 0
}

module "rds" {
  source = "../../modules/rds"
  tags   = { Component = "database" }

  name_prefix               = "asset-mgr-dev"
  db_subnet_ids             = module.network.db_subnet_ids
  db_sg_id                  = module.security_groups.db_sg_id
  master_secret_kms_key_arn = module.secrets.secrets_kms_key_arn
}

module "alb" {
  source = "../../modules/alb"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-dev"

  # D§21 item 2 (resolved 2026-07-17): dev deployment lives at
  # dev.app.avroassets.com in the avroassets.com zone.
  domain_name    = "dev.app.avroassets.com"
  hosted_zone_id = "Z0694811WPAM4YV8TQ17"

  vpc_id            = module.network.vpc_id
  public_subnet_ids = module.network.public_subnet_ids
  alb_sg_id         = module.security_groups.alb_sg_id
}

module "attachments" {
  source = "../../modules/attachments-bucket"
  tags   = { Component = "storage" }

  name_prefix = "asset-mgr-dev"
}

module "clamav" {
  source = "../../modules/lambda-clamav"
  tags   = { Component = "security" }

  name_prefix = "asset-mgr-dev"
  bucket_id   = module.attachments.bucket_name
  bucket_arn  = module.attachments.bucket_arn
  kms_key_arn = module.attachments.kms_key_arn
  image_tag   = var.scanner_image_tag
}

module "ecs" {
  source = "../../modules/ecs"
  tags   = { Component = "api" }

  name_prefix      = "asset-mgr-dev"
  app_subnet_ids   = module.network.app_subnet_ids
  app_sg_id        = module.security_groups.app_sg_id
  target_group_arn = module.alb.target_group_arn

  # Tag owned by the CI publish job from P2-01 on (CI-406).
  image = "104322895649.dkr.ecr.us-east-1.amazonaws.com/asset-mgr-dev-app:${var.app_image_tag}"

  db_credentials_secret_arn = module.rds.master_user_secret_arn
  db_host                   = module.rds.address
  db_name                   = module.rds.db_name
  secrets_kms_key_arn       = module.secrets.secrets_kms_key_arn
  secret_arn_prefix         = module.secrets.secret_arn_prefix
  secrets_prefix            = "asset-mgr/dev" # checkov:skip=CKV_SECRET_6 not a secret — Secrets Manager name prefix
  app_origin                = "https://dev.app.avroassets.com"

  attachments_bucket_arn  = module.attachments.bucket_arn
  attachments_bucket_name = module.attachments.bucket_name
  notify_from_email       = "no-reply@avroassets.com"
  attachments_kms_key_arn = module.attachments.kms_key_arn

  # D§18's canonical /ecs/asset-mgmt/* names belong to prod; dev is
  # suffixed because both envs share one account (P1-11).
  log_prefix = "/ecs/asset-mgmt-dev"

  setup_role_arn = var.setup_role_arn
}

module "observability" {
  source = "../../modules/observability"
  tags   = { Component = "monitoring" }

  name_prefix = "asset-mgr-dev"

  # Stakeholder-provided temporary alerts address (2026-07-17); swap when a
  # permanent distribution list exists.
  alarm_email = "avroassetsalerts@gmail.com"

  logs_kms_key_arn    = module.ecs.logs_kms_key_arn
  secrets_kms_key_arn = module.secrets.secrets_kms_key_arn
  secrets_prefix      = "asset-mgr/dev" # checkov:skip=CKV_SECRET_6 not a secret — Secrets Manager name prefix
  app_log_group_name  = module.ecs.app_log_group_name
  log_prefix          = "/ecs/asset-mgmt-dev"

  alb_arn_suffix          = module.alb.alb_arn_suffix
  target_group_arn_suffix = module.alb.target_group_arn_suffix
  ecs_cluster_name        = module.ecs.cluster_name
  ecs_service_name        = module.ecs.service_name
  rds_identifier          = module.rds.identifier
}

output "vpc_id" {
  value = module.network.vpc_id
}

output "attachments_bucket" {
  value = module.attachments.bucket_name
}

output "app_url" {
  value = module.alb.app_url
}

output "db_endpoint" {
  value = module.rds.endpoint
}

output "nat_public_ip" {
  description = "Static egress IP for IdP allowlists"
  value       = module.network.nat_public_ip
}

output "deployed_commit" {
  description = "Git commit of the last apply"
  value       = var.deployed_commit
}
