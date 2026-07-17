output "app_push_role_arn" {
  value = aws_iam_role.app_push.arn
}

output "infra_apply_role_arn" {
  value = aws_iam_role.infra_apply.arn
}

output "oidc_provider_arn" {
  value = aws_iam_openid_connect_provider.github.arn
}
