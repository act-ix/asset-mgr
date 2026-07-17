variable "region" {
  description = "AWS region for the state backend"
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "Project tag value (cost-allocation tag, IAC-402)"
  type        = string
  default     = "asset-mgr"
}
