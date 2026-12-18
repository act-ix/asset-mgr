variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "domain_name" {
  description = "FQDN served by this ALB (e.g. dev.app.avroassets.com)"
  type        = string
}

variable "hosted_zone_id" {
  description = "Route 53 hosted zone for the domain"
  type        = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "alb_sg_id" {
  description = "alb-sg per D§15.2"
  type        = string
}

variable "app_port" {
  type    = number
  default = 3000
}

variable "access_logs_bucket" {
  description = "S3 bucket for ALB access logs (empty string disables; enable in prod)"
  type        = string
  default     = ""
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
