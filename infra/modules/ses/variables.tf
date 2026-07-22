variable "domain" {
  description = "Sending domain to verify as an SES identity (e.g. avroassets.com)."
  type        = string
}

variable "hosted_zone_id" {
  description = "Route 53 hosted zone ID for the domain (DKIM/MAIL FROM records land here)."
  type        = string
}

variable "mail_from_subdomain" {
  description = "Subdomain used as the custom MAIL FROM domain (bounces return here; SPF aligns)."
  type        = string
  default     = "mail"
}
