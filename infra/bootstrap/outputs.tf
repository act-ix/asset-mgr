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

output "gha_app_push_role_arn" {
  value = module.github_oidc.app_push_role_arn
}

output "gha_infra_apply_role_arn" {
  value = module.github_oidc.infra_apply_role_arn
}

output "deployed_commit" {
  description = "Git commit of the last apply"
  value       = var.deployed_commit
}
