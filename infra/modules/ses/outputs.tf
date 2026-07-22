output "identity_arn" {
  description = "ARN of the domain email identity (for scoping ses:SendEmail)."
  value       = aws_sesv2_email_identity.domain.arn
}

output "domain" {
  description = "The verified sending domain."
  value       = aws_sesv2_email_identity.domain.email_identity
}
