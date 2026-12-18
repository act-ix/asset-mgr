# Security groups (P1-03) — exactly per D§15.2 (INF-305). The SG spec is
# normative: never widen a rule to make something work (AGENTS.md §8).
#
# | SG      | Inbound                              | Outbound                        |
# | alb-sg  | 443 from 0.0.0.0/0 (80 redirect only)| app port to app-sg              |
# | app-sg  | app port from alb-sg                 | 5432 to db-sg; 443 to endpoints |
# |         |                                      | + NAT (IdP/Google/SES egress)   |
# | db-sg   | 5432 from app-sg                     | none                            |
# | vpce-sg | 443 from app-sg                      | —                               |

terraform {
  required_version = ">= 1.12"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# ---- alb-sg -------------------------------------------------------------------

resource "aws_security_group" "alb" {
  #checkov:skip=CKV2_AWS_5:Attached by the ALB module (P1-04)
  name        = "${var.name_prefix}-alb-sg"
  description = "ALB: public HTTPS in, app port out"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-alb-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  description       = "Public HTTPS"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
  cidr_ipv4         = "0.0.0.0/0"

  tags = var.tags
}

resource "aws_vpc_security_group_ingress_rule" "alb_http_redirect" {
  #checkov:skip=CKV_AWS_260:Port 80 is open by design solely for the HTTP->HTTPS redirect listener (D§15.2, INF-302)
  security_group_id = aws_security_group.alb.id
  description       = "HTTP open only for the HTTPS redirect listener (D15.2)"
  from_port         = 80
  to_port           = 80
  ip_protocol       = "tcp"
  cidr_ipv4         = "0.0.0.0/0"

  tags = var.tags
}

resource "aws_vpc_security_group_egress_rule" "alb_to_app" {
  security_group_id            = aws_security_group.alb.id
  description                  = "App port to app-sg only"
  from_port                    = var.app_port
  to_port                      = var.app_port
  ip_protocol                  = "tcp"
  referenced_security_group_id = aws_security_group.app.id

  tags = var.tags
}

# ---- app-sg -------------------------------------------------------------------

resource "aws_security_group" "app" {
  #checkov:skip=CKV2_AWS_5:Attached by the ECS service module (P1-06)
  name        = "${var.name_prefix}-app-sg"
  description = "App tasks: app port from ALB; Postgres + HTTPS egress"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "app_from_alb" {
  security_group_id            = aws_security_group.app.id
  description                  = "App port from alb-sg"
  from_port                    = var.app_port
  to_port                      = var.app_port
  ip_protocol                  = "tcp"
  referenced_security_group_id = aws_security_group.alb.id

  tags = var.tags
}

resource "aws_vpc_security_group_egress_rule" "app_to_db" {
  security_group_id            = aws_security_group.app.id
  description                  = "Postgres to db-sg"
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
  referenced_security_group_id = aws_security_group.db.id

  tags = var.tags
}

# 443 egress covers VPC endpoints and NAT-routed IdP/Google API/SES/AWS API
# calls; the destination network path is constrained by route tables (P1-02).
resource "aws_vpc_security_group_egress_rule" "app_https_out" {
  security_group_id = aws_security_group.app.id
  description       = "HTTPS to endpoints + NAT egress (IdP/Google API/SES)"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
  cidr_ipv4         = "0.0.0.0/0"

  tags = var.tags
}

# ---- db-sg ----------------------------------------------------------------------

resource "aws_security_group" "db" {
  #checkov:skip=CKV2_AWS_5:Attached by the RDS module (P1-05)
  name        = "${var.name_prefix}-db-sg"
  description = "RDS: Postgres from app-sg only, no egress"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-db-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "db_from_app" {
  security_group_id            = aws_security_group.db.id
  description                  = "Postgres from app-sg"
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
  referenced_security_group_id = aws_security_group.app.id

  tags = var.tags
}

# D§15.2: db-sg outbound "none" — no egress rules declared.

# ---- vpce-sg (prod / when interface endpoints exist) -----------------------------

resource "aws_security_group" "vpce" {
  #checkov:skip=CKV2_AWS_5:Attached to interface endpoints when created (prod, P10-02)
  count = var.create_vpce_sg ? 1 : 0

  name        = "${var.name_prefix}-vpce-sg"
  description = "Interface endpoints: HTTPS from app-sg"
  vpc_id      = var.vpc_id

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpce-sg" })
}

resource "aws_vpc_security_group_ingress_rule" "vpce_from_app" {
  count = var.create_vpce_sg ? 1 : 0

  security_group_id            = aws_security_group.vpce[0].id
  description                  = "HTTPS from app-sg"
  from_port                    = 443
  to_port                      = 443
  ip_protocol                  = "tcp"
  referenced_security_group_id = aws_security_group.app.id

  tags = var.tags
}
