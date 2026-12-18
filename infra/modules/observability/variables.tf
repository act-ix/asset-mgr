variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "alarm_email" {
  description = "Admin email for the SNS alarm subscription (empty = topic only, subscribe later)"
  type        = string
  default     = ""
}

variable "logs_kms_key_arn" {
  description = "CMK for /ecs/asset-mgmt/* log groups (from the ECS module)"
  type        = string
}

variable "secrets_kms_key_arn" {
  description = "CMK for Secrets Manager entries (setup-token secret)"
  type        = string
}

variable "secrets_prefix" {
  description = "Secrets Manager name prefix (e.g. asset-mgr/dev)"
  type        = string
}

variable "app_log_group_name" {
  description = "Application log group (P1-07)"
  type        = string
}

variable "log_prefix" {
  description = "CloudWatch log-group prefix (matches the ECS module's)"
  type        = string
  default     = "/ecs/asset-mgmt"
}

variable "alb_arn_suffix" {
  type = string
}

variable "target_group_arn_suffix" {
  type = string
}

variable "ecs_cluster_name" {
  type = string
}

variable "ecs_service_name" {
  type = string
}

variable "rds_identifier" {
  type = string
}

variable "desired_count" {
  description = "ECS desired count the running-count alarm compares against"
  type        = number
  default     = 1
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
