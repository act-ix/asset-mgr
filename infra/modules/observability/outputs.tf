output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}

output "audit_log_group_name" {
  value = aws_cloudwatch_log_group.audit.name
}

output "setup_token_secret_arn" {
  description = "ARN of the one-time setup-token secret (FR-183)"
  value       = aws_secretsmanager_secret.setup_token.arn
}

output "setup_token" {
  description = "One-time setup-wizard token for the runbook (sensitive; not a login credential)"
  value       = random_password.setup_token.result
  sensitive   = true
}

output "dashboard_name" {
  value = aws_cloudwatch_dashboard.main.dashboard_name
}
