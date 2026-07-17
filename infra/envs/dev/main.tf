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
