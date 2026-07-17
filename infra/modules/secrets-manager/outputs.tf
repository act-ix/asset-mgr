output "shell_secret_arns" {
  description = "Map of shell-secret key -> ARN (session, OIDC, AI, workspace, log-destination)"
  value       = { for k, s in aws_secretsmanager_secret.shell : k => s.arn }
}

output "secrets_kms_key_arn" {
  value = aws_kms_key.secrets.arn
}

output "secret_arn_prefix" {
  description = "ARN prefix for scoping task-role secret access (D§16)"
  value       = "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:${var.name_prefix}/*"
}
