output "endpoint" {
  value = aws_db_instance.this.endpoint
}

output "identifier" {
  description = "Dimension value for CloudWatch RDS metrics"
  value       = aws_db_instance.this.identifier
}

output "address" {
  value = aws_db_instance.this.address
}

output "db_name" {
  value = aws_db_instance.this.db_name
}

output "master_user_secret_arn" {
  description = "ARN of the RDS-managed master credential in Secrets Manager (inject by ARN, D§13)"
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "rds_kms_key_arn" {
  value = aws_kms_key.rds.arn
}
