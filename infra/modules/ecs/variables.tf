variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "app_subnet_ids" {
  description = "Private app subnets"
  type        = list(string)
}

variable "app_sg_id" {
  description = "app-sg per D§15.2"
  type        = string
}

variable "target_group_arn" {
  description = "ALB target group (P1-04)"
  type        = string
}

variable "app_port" {
  type    = number
  default = 3000
}

variable "image" {
  description = "Full image URI to run (placeholder until the CI publish job takes over, CI-406)"
  type        = string
}

variable "cpu" {
  description = "Fargate task CPU units (0.5 vCPU per D§15.3)"
  type        = number
  default     = 512
}

variable "memory" {
  description = "Fargate task memory MiB (1 GB per D§15.3)"
  type        = number
  default     = 1024
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "db_credentials_secret_arn" {
  description = "RDS-managed master credential ARN (injected by ARN, never by value)"
  type        = string
}

variable "db_host" {
  type = string
}

variable "db_port" {
  type    = number
  default = 5432
}

variable "db_name" {
  type = string
}

variable "secrets_kms_key_arn" {
  description = "CMK protecting app secrets (execution role must decrypt to inject)"
  type        = string
}

variable "secret_arn_prefix" {
  description = "ARN prefix for the app's Secrets Manager scope (D§16)"
  type        = string
}

variable "secrets_prefix" {
  description = "Secrets Manager name prefix the app reads at runtime (e.g. asset-mgr/dev)"
  type        = string
}

variable "app_origin" {
  description = "Canonical application origin, e.g. https://dev.app.avroassets.com (OIDC redirect URIs, CSRF Origin checks — D§7.1/7.4)"
  type        = string
}

variable "attachments_bucket_arn" {
  type = string
}

variable "attachments_bucket_name" {
  description = "Attachments bucket name, passed to the app as ATTACHMENTS_BUCKET (FR-122, D§12) — non-secret"
  type        = string
}

variable "attachments_kms_key_arn" {
  type = string
}

variable "notify_from_email" {
  description = "SES sender for notification digests, passed to the app as NOTIFY_FROM_EMAIL (FR-143, D§10) — non-secret; the identity lives in the bootstrap root"
  type        = string
}

variable "log_prefix" {
  description = "CloudWatch log-group prefix (D§18 names prod /ecs/asset-mgmt; other envs suffix it to avoid same-account collisions)"
  type        = string
  default     = "/ecs/asset-mgmt"
}

variable "setup_role_arn" {
  description = "Administrator-supplied assumable role for automatic first-run setup (FR-183 #7, D§13a/§16). When set, the task role gains sts:AssumeRole on exactly this ARN; set back to null (and re-apply) after setup completes to revoke the temporary elevation."
  type        = string
  default     = null
}

variable "app_log_retention_days" {
  description = "Initial app-group retention; the application manages it thereafter (FR-182 #5)"
  type        = number
  default     = 90
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
