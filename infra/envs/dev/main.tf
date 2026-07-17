# Dev environment root (D§16). Modules attach here as Phase 1 progresses:
# network (P1-02), security groups (P1-03), ALB/ACM (P1-04), RDS (P1-05), etc.

provider "aws" {
  region = var.region

  # IAC-402: every resource tagged via default_tags; Project is the
  # cost-allocation tag consumed by the FinOps ledger.
  default_tags {
    tags = {
      Project     = "asset-mgr"
      Environment = "dev"
      ManagedBy   = "terraform"
    }
  }
}

variable "region" {
  description = "AWS region"
  type        = string
  default     = "us-east-1"
}

module "network" {
  source = "../../modules/network"

  name_prefix = "asset-mgr-dev"
  azs         = ["${var.region}a", "${var.region}b"]

  # INF-301 as amended 2026-07-17: dev uses the self-managed fck-nat instance.
  nat_type = "instance"
}

module "security_groups" {
  source = "../../modules/security-groups"

  name_prefix = "asset-mgr-dev"
  vpc_id      = module.network.vpc_id

  # Dev has no interface endpoints (D§22 item 3), so no vpce-sg.
  create_vpce_sg = false
}

module "secrets" {
  source = "../../modules/secrets-manager"

  name_prefix = "asset-mgr/dev"

  # Dev: immediate deletion so environment teardown/recreate cycles work.
  recovery_window_days = 0
}

module "rds" {
  source = "../../modules/rds"

  name_prefix               = "asset-mgr-dev"
  db_subnet_ids             = module.network.db_subnet_ids
  db_sg_id                  = module.security_groups.db_sg_id
  master_secret_kms_key_arn = module.secrets.secrets_kms_key_arn
}

module "alb" {
  source = "../../modules/alb"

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

  name_prefix = "asset-mgr-dev"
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
