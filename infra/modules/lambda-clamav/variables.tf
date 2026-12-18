variable "name_prefix" {
  description = "Resource name prefix (e.g. asset-mgr-dev)"
  type        = string
}

variable "bucket_id" {
  description = "Attachments bucket name (notification target)"
  type        = string
}

variable "bucket_arn" {
  description = "Attachments bucket ARN"
  type        = string
}

variable "kms_key_arn" {
  description = "Attachments bucket CMK — scanner decrypts objects and re-encrypts quarantine copies"
  type        = string
}

variable "image_tag" {
  description = "Scanner image tag in the module's ECR repo. Empty (bootstrap) creates only the repo + role so the first image can be pushed before the function exists; set it once the scanner-image workflow has pushed (see .github/workflows/scanner-image.yml)."
  type        = string
  default     = ""
}

variable "log_retention_days" {
  description = "Scanner log-group retention"
  type        = number
  default     = 90
}

variable "tags" {
  description = "Tags merged into every taggable resource in this module, on top of the provider default_tags (e.g. Component)"
  type        = map(string)
  default     = {}
}
