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

variable "deploy_environments" {
  description = "GitHub Environment names whose jobs may assume the roles (environment-bound jobs present environment: subs instead of ref:)"
  type        = list(string)
  default     = ["dev"]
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

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
