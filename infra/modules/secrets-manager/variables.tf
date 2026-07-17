variable "name_prefix" {
  description = "Secret name prefix, e.g. asset-mgr/dev"
  type        = string
}

variable "recovery_window_days" {
  description = "Secrets Manager recovery window (0 allows immediate delete in dev)"
  type        = number
  default     = 7
}
