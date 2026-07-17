output "state_bucket" {
  description = "Terraform state bucket name (use in envs/*/backend.tf)"
  value       = aws_s3_bucket.tfstate.bucket
}

output "lock_table" {
  description = "DynamoDB lock table name (use in envs/*/backend.tf)"
  value       = aws_dynamodb_table.tf_lock.name
}

output "state_kms_key_arn" {
  description = "KMS key encrypting the state bucket"
  value       = aws_kms_key.tfstate.arn
}
