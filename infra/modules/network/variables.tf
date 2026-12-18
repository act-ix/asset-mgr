variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "vpc_cidr" {
  description = "VPC CIDR (D§15.1)"
  type        = string
  default     = "10.20.0.0/22"
}

variable "azs" {
  description = "Two availability zones"
  type        = list(string)

  validation {
    condition     = length(var.azs) == 2
    error_message = "Exactly 2 AZs per INF-300."
  }
}

variable "public_subnet_cidrs" {
  type    = list(string)
  default = ["10.20.0.0/26", "10.20.0.64/26"]
}

variable "app_subnet_cidrs" {
  type    = list(string)
  default = ["10.20.1.0/25", "10.20.1.128/25"]
}

variable "db_subnet_cidrs" {
  type    = list(string)
  default = ["10.20.2.0/26", "10.20.2.64/26"]
}

variable "nat_type" {
  description = "NAT egress implementation (INF-301 as amended 2026-07-17): 'instance' (fck-nat, dev) or 'gateway' (managed, prod)"
  type        = string

  validation {
    condition     = contains(["instance", "gateway"], var.nat_type)
    error_message = "nat_type must be 'instance' or 'gateway'."
  }
}

variable "nat_instance_type" {
  description = "Instance type for nat_type = 'instance'"
  type        = string
  default     = "t4g.nano"
}

variable "flow_logs_retention_days" {
  description = "VPC flow-log CloudWatch retention (network telemetry, distinct from the app/audit groups of FR-182)"
  type        = number
  default     = 365
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
