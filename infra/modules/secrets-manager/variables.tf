variable "name_prefix" {
  description = "Secret name prefix, e.g. asset-mgr/dev"
  type        = string
}

variable "recovery_window_days" {
  description = "Secrets Manager recovery window (0 allows immediate delete in dev)"
  type        = number
  default     = 7
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
