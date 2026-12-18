# Prod environment root (P1-11, D§16). Composition only — prod is
# **never applied from a workstation**: applies flow through the infra
# pipeline behind the GitHub Environment approval gate (CI-410/412,
# stood up at P10-02). Env config is inline (non-secret values only);
# see the dev root for why tfvars are not used.
#
# Prod posture vs dev (INF-301 as amended; D§22 item 3):
#   - managed NAT Gateway (not a NAT instance)
#   - separate VPC CIDR (no peering planned; distinct for clarity)
#   - interface-endpoint decision lands at the P10-02 stand-up review
#   - Multi-AZ RDS decision lands at P10-02
#   - domain: app.avroassets.com (apex is the S3 marketing site;
#     test.app.avroassets.com reserved for a test env if stood up)

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "asset-mgr"
      FinOps      = "asset-mgr"
      Environment = "Production"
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

variable "setup_role_arn" {
  description = "Assumable role for automatic first-run setup (FR-183 #7, D§13a). Set with -var for the setup window; return to null and re-apply to revoke."
  type        = string
  default     = null
}

variable "deployed_commit" {
  description = "Git commit being deployed"
  type        = string
  default     = "unknown"
}

module "network" {
  source = "../../modules/network"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-prod"
  azs         = ["${var.region}a", "${var.region}b"]

  # Distinct CIDR from dev's 10.20.0.0/22.
  vpc_cidr            = "10.24.0.0/22"
  public_subnet_cidrs = ["10.24.0.0/26", "10.24.0.64/26"]
  app_subnet_cidrs    = ["10.24.1.0/25", "10.24.1.128/25"]
  db_subnet_cidrs     = ["10.24.2.0/26", "10.24.2.64/26"]

  # INF-301: prod uses the managed NAT Gateway.
  nat_type = "gateway"
}

module "security_groups" {
  source = "../../modules/security-groups"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-prod"
  vpc_id      = module.network.vpc_id

  # Interface-endpoint posture decided at P10-02; SG is cheap to carry.
  create_vpce_sg = true
}

module "secrets" {
  source = "../../modules/secrets-manager"
  tags   = { Component = "security" }

  name_prefix          = "asset-mgr/prod"
  recovery_window_days = 7
}

module "rds" {
  source = "../../modules/rds"
  tags   = { Component = "database" }

  name_prefix               = "asset-mgr-prod"
  db_subnet_ids             = module.network.db_subnet_ids
  db_sg_id                  = module.security_groups.db_sg_id
  master_secret_kms_key_arn = module.secrets.secrets_kms_key_arn

  # Multi-AZ decision at P10-02; single-AZ until then.
  multi_az = false
}

module "alb" {
  source = "../../modules/alb"
  tags   = { Component = "network" }

  name_prefix = "asset-mgr-prod"

  # D§21 item 2: prod app at app.avroassets.com (login at /login).
  domain_name    = "app.avroassets.com"
  hosted_zone_id = "Z0694811WPAM4YV8TQ17"

  vpc_id            = module.network.vpc_id
  public_subnet_ids = module.network.public_subnet_ids
  alb_sg_id         = module.security_groups.alb_sg_id
}

module "attachments" {
  source = "../../modules/attachments-bucket"
  tags   = { Component = "storage" }

  name_prefix = "asset-mgr-prod"
}

module "clamav" {
  source = "../../modules/lambda-clamav"
  tags   = { Component = "security" }

  name_prefix = "asset-mgr-prod"
  bucket_id   = module.attachments.bucket_name
  bucket_arn  = module.attachments.bucket_arn
  kms_key_arn = module.attachments.kms_key_arn
  # Bootstrap posture until P10-02 launch: repo + role only, no function —
  # pin the tag when the prod image is pushed at launch.
  image_tag = ""
}

module "ecs" {
  source = "../../modules/ecs"
  tags   = { Component = "api" }

  name_prefix      = "asset-mgr-prod"
  app_subnet_ids   = module.network.app_subnet_ids
  app_sg_id        = module.security_groups.app_sg_id
  target_group_arn = module.alb.target_group_arn

  # Set by the CI publish job at deploy time (CI-406); placeholder tag
  # named here so the first pipeline apply has a target.
  image = "104322895649.dkr.ecr.us-east-1.amazonaws.com/asset-mgr-prod-app:bootstrap"

  db_credentials_secret_arn = module.rds.master_user_secret_arn
  db_host                   = module.rds.address
  db_name                   = module.rds.db_name
  secrets_kms_key_arn       = module.secrets.secrets_kms_key_arn
  secret_arn_prefix         = module.secrets.secret_arn_prefix
  secrets_prefix            = "asset-mgr/prod" # checkov:skip=CKV_SECRET_6 not a secret — Secrets Manager name prefix
  app_origin                = "https://app.avroassets.com"

  attachments_bucket_arn  = module.attachments.bucket_arn
  attachments_bucket_name = module.attachments.bucket_name
  notify_from_email       = "no-reply@avroassets.com"
  attachments_kms_key_arn = module.attachments.kms_key_arn

  setup_role_arn = var.setup_role_arn
}

module "observability" {
  source = "../../modules/observability"
  tags   = { Component = "monitoring" }

  name_prefix = "asset-mgr-prod"
  alarm_email = "" # stakeholder address at P10-02

  logs_kms_key_arn    = module.ecs.logs_kms_key_arn
  secrets_kms_key_arn = module.secrets.secrets_kms_key_arn
  secrets_prefix      = "asset-mgr/prod" # checkov:skip=CKV_SECRET_6 not a secret — Secrets Manager name prefix
  app_log_group_name  = module.ecs.app_log_group_name

  alb_arn_suffix          = module.alb.alb_arn_suffix
  target_group_arn_suffix = module.alb.target_group_arn_suffix
  ecs_cluster_name        = module.ecs.cluster_name
  ecs_service_name        = module.ecs.service_name
  rds_identifier          = module.rds.identifier
}

output "app_url" {
  value = module.alb.app_url
}

output "deployed_commit" {
  description = "Git commit of the last apply"
  value       = var.deployed_commit
}
