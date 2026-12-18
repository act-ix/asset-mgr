variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "vpc_id" {
  type = string
}

variable "app_port" {
  description = "Container port the ALB forwards to (D§15.2)"
  type        = number
  default     = 3000
}

variable "create_vpce_sg" {
  description = "Create vpce-sg. Dev omits interface endpoints (D§22 item 3), so no endpoint SG is needed there."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
