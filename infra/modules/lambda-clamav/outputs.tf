output "ecr_repository_url" {
  value = aws_ecr_repository.scanner.repository_url
}

output "function_name" {
  description = "Scanner function name (empty until an image tag is pinned)"
  value       = var.image_tag != "" ? aws_lambda_function.scanner[0].function_name : ""
}

output "scanner_role_arn" {
  value = aws_iam_role.scanner.arn
}
