variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "db_subnet_ids" {
  description = "Private DB subnets (no internet route — INF-300)"
  type        = list(string)
}

variable "db_sg_id" {
  description = "db-sg per D§15.2 (5432 from app-sg only)"
  type        = string
}

variable "engine_version" {
  type    = string
  default = "18.4"
}

variable "instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "allocated_storage" {
  type    = number
  default = 20
}

variable "max_allocated_storage" {
  description = "Storage autoscaling ceiling (INF-304)"
  type        = number
  default     = 50
}

variable "backup_retention_days" {
  type    = number
  default = 7
}

variable "master_secret_kms_key_arn" {
  description = "CMK for the RDS-managed master credential in Secrets Manager (P1-06 amendment)"
  type        = string
}

variable "multi_az" {
  description = "Dev: false (cost); prod decides at P10-02"
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
