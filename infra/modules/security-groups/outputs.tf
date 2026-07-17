output "alb_sg_id" {
  value = aws_security_group.alb.id
}

output "app_sg_id" {
  value = aws_security_group.app.id
}

output "db_sg_id" {
  value = aws_security_group.db.id
}

output "vpce_sg_id" {
  value = var.create_vpce_sg ? aws_security_group.vpce[0].id : null
}
