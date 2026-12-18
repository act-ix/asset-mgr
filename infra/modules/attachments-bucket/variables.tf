variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "ia_transition_days" {
  description = "Days before current versions transition to STANDARD_IA (INF-307)"
  type        = number
  default     = 90
}

variable "noncurrent_expiration_days" {
  description = "Days before noncurrent versions expire — NFR-207 purge window (D§12)"
  type        = number
  default     = 30
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
