output "vpc_id" {
  value = aws_vpc.this.id
}

output "vpc_cidr" {
  value = aws_vpc.this.cidr_block
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "app_subnet_ids" {
  value = aws_subnet.app[*].id
}

output "db_subnet_ids" {
  value = aws_subnet.db[*].id
}

output "db_route_table_id" {
  description = "Exposed for the INF-300 plan assertion (no 0.0.0.0/0 route)"
  value       = aws_route_table.db.id
}

output "nat_public_ip" {
  description = "Static egress IP (EIP) — for IdP allowlists"
  value       = aws_eip.nat.public_ip
}
