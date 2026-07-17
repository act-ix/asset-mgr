variable "github_repo" {
  description = "GitHub org/repo allowed to assume the deploy roles"
  type        = string
  default     = "act-ix/asset-mgr"
}

variable "deploy_branch" {
  description = "Branch whose workflow runs may assume the roles"
  type        = string
  default     = "main"
}

variable "github_repo_immutable" {
  description = "ID-annotated org/repo form (org@id/repo@id) used by GitHub's immutable sub claims; empty to skip"
  type        = string
  default     = ""
}

variable "name_prefix" {
  description = "Project-level prefix (roles are account-global, not per-env)"
  type        = string
  default     = "asset-mgr"
}

variable "state_bucket_arn" {
  description = "Terraform state bucket ARN (infra role needs it)"
  type        = string
}

variable "lock_table_arn" {
  description = "Terraform lock table ARN"
  type        = string
}
