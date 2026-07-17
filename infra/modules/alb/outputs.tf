output "alb_arn" {
  value = aws_lb.this.arn
}

output "alb_arn_suffix" {
  description = "Dimension value for CloudWatch ALB metrics"
  value       = aws_lb.this.arn_suffix
}

output "target_group_arn_suffix" {
  value = aws_lb_target_group.app.arn_suffix
}

output "alb_dns_name" {
  value = aws_lb.this.dns_name
}

output "target_group_arn" {
  value = aws_lb_target_group.app.arn
}

output "certificate_arn" {
  value = aws_acm_certificate_validation.this.certificate_arn
}

output "app_url" {
  value = "https://${var.domain_name}"
}
