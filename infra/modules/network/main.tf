# Network module (P1-02): VPC per D§15.1 — public / private-app / private-DB
# subnets across 2 AZs, single NAT egress (INF-301 as amended 2026-07-17:
# instance for dev, gateway for prod), S3 gateway endpoint. DB subnets have
# no route to the internet (INF-300). Interface endpoints intentionally
# omitted (D§22 item 3, resolved for dev; prod posture decided at P10-02).

terraform {
  required_version = ">= 1.12"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

data "aws_region" "current" {}

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = merge(var.tags, { Name = "${var.name_prefix}-vpc" })
}

# Lock the default SG to no traffic (unused; all workloads get explicit SGs).
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-default-locked" })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-igw" })
}

# ---- Subnets -----------------------------------------------------------------

resource "aws_subnet" "public" {
  count = 2

  vpc_id                  = aws_vpc.this.id
  cidr_block              = var.public_subnet_cidrs[count.index]
  availability_zone       = var.azs[count.index]
  map_public_ip_on_launch = false

  tags = merge(var.tags, { Name = "${var.name_prefix}-public-${var.azs[count.index]}", Tier = "public" })
}

resource "aws_subnet" "app" {
  count = 2

  vpc_id            = aws_vpc.this.id
  cidr_block        = var.app_subnet_cidrs[count.index]
  availability_zone = var.azs[count.index]

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-${var.azs[count.index]}", Tier = "app" })
}

resource "aws_subnet" "db" {
  count = 2

  vpc_id            = aws_vpc.this.id
  cidr_block        = var.db_subnet_cidrs[count.index]
  availability_zone = var.azs[count.index]

  tags = merge(var.tags, { Name = "${var.name_prefix}-db-${var.azs[count.index]}", Tier = "db" })
}

# ---- NAT egress (single, INF-301 as amended) ----------------------------------

locals {
  use_nat_instance = var.nat_type == "instance"
}

data "aws_ami" "fck_nat" {
  count = local.use_nat_instance ? 1 : 0

  most_recent = true
  owners      = ["568608671756"] # fck-nat official AMI account

  filter {
    name   = "name"
    values = ["fck-nat-al2023-hvm-*-arm64-ebs"]
  }
}

resource "aws_security_group" "nat" {
  #checkov:skip=CKV_AWS_382:A NAT instance forwards arbitrary VPC egress by design (INF-301 as amended); app-tier egress is constrained by app-sg
  count = local.use_nat_instance ? 1 : 0

  name        = "${var.name_prefix}-nat-sg"
  description = "NAT instance: forward traffic from inside the VPC only"
  vpc_id      = aws_vpc.this.id

  ingress {
    description = "All traffic from within the VPC (app subnets route 0/0 here)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr]
  }

  egress {
    description = "Internet egress (IdP, Google APIs, SES, AWS APIs)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat-sg" })
}

# Minimal role so the NAT instance is reachable via SSM Session Manager
# (no SSH keys, no inbound admin ports).
data "aws_iam_policy_document" "nat_assume" {
  count = local.use_nat_instance ? 1 : 0

  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "nat" {
  count = local.use_nat_instance ? 1 : 0

  name               = "${var.name_prefix}-nat"
  assume_role_policy = data.aws_iam_policy_document.nat_assume[0].json

  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "nat_ssm" {
  count = local.use_nat_instance ? 1 : 0

  role       = aws_iam_role.nat[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "nat" {
  count = local.use_nat_instance ? 1 : 0

  name = "${var.name_prefix}-nat"
  role = aws_iam_role.nat[0].name

  tags = var.tags
}

resource "aws_instance" "nat" {
  count = local.use_nat_instance ? 1 : 0

  ami                    = data.aws_ami.fck_nat[0].id
  instance_type          = var.nat_instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.nat[0].id]
  iam_instance_profile   = aws_iam_instance_profile.nat[0].name
  source_dest_check      = false
  ebs_optimized          = true
  monitoring             = true

  metadata_options {
    http_tokens   = "required" # IMDSv2 only
    http_endpoint = "enabled"
  }

  root_block_device {
    encrypted   = true
    volume_type = "gp3"
  }

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat" })
}

resource "aws_eip" "nat" {
  domain = "vpc"

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat-eip" })
}

resource "aws_eip_association" "nat_instance" {
  count = local.use_nat_instance ? 1 : 0

  allocation_id = aws_eip.nat.id
  instance_id   = aws_instance.nat[0].id
}

resource "aws_nat_gateway" "this" {
  count = local.use_nat_instance ? 0 : 1

  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id

  tags = merge(var.tags, { Name = "${var.name_prefix}-nat-gw" })

  depends_on = [aws_internet_gateway.this]
}

# ---- Route tables --------------------------------------------------------------

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-public-rt" })
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count = 2

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "app" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-app-rt" })
}

# fck-nat routes via the instance's primary ENI; managed NAT via the gateway.
# Exactly one target is non-null by construction — tflint's static check
# cannot see through the conditional.
# tflint-ignore: aws_route_specified_multiple_targets
resource "aws_route" "app_nat" {
  route_table_id         = aws_route_table.app.id
  destination_cidr_block = "0.0.0.0/0"

  network_interface_id = local.use_nat_instance ? aws_instance.nat[0].primary_network_interface_id : null
  nat_gateway_id       = local.use_nat_instance ? null : aws_nat_gateway.this[0].id
}

resource "aws_route_table_association" "app" {
  count = 2

  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app.id
}

# DB route table: local routes only — no 0.0.0.0/0, ever (INF-300).
resource "aws_route_table" "db" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name_prefix}-db-rt" })
}

resource "aws_route_table_association" "db" {
  count = 2

  subnet_id      = aws_subnet.db[count.index].id
  route_table_id = aws_route_table.db.id
}

# ---- S3 gateway endpoint (free) -------------------------------------------------

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.app.id]

  tags = merge(var.tags, { Name = "${var.name_prefix}-s3-endpoint" })
}

# ---- VPC flow logs ---------------------------------------------------------------

data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "flow_logs_key" {
  # In a KMS key policy, Resource "*" means "this key" — not all resources.
  #checkov:skip=CKV_AWS_109:KMS key policy — Resource "*" is scoped to this key by definition
  #checkov:skip=CKV_AWS_111:KMS key policy — Resource "*" is scoped to this key by definition
  #checkov:skip=CKV_AWS_356:KMS key policy — Resource "*" is scoped to this key by definition
  statement {
    sid       = "AccountRootAdmin"
    effect    = "Allow"
    actions   = ["kms:*"]
    resources = ["*"]

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }

  statement {
    sid    = "CloudWatchLogsUse"
    effect = "Allow"

    actions = [
      "kms:Encrypt",
      "kms:Decrypt",
      "kms:ReEncrypt*",
      "kms:GenerateDataKey*",
      "kms:Describe*",
    ]
    resources = ["*"]

    principals {
      type        = "Service"
      identifiers = ["logs.${data.aws_region.current.region}.amazonaws.com"]
    }

    condition {
      test     = "ArnLike"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:aws:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:log-group:/vpc/${var.name_prefix}/*"]
    }
  }
}

# D§14: CloudWatch Logs encrypted with a customer-managed key.
resource "aws_kms_key" "flow_logs" {
  description         = "${var.name_prefix} VPC flow-log group encryption"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.flow_logs_key.json

  tags = merge(var.tags, { Name = "${var.name_prefix}-flow-logs" })
}

resource "aws_kms_alias" "flow_logs" {
  name          = "alias/${var.name_prefix}-flow-logs"
  target_key_id = aws_kms_key.flow_logs.key_id
}

resource "aws_cloudwatch_log_group" "flow_logs" {
  name              = "/vpc/${var.name_prefix}/flow-logs"
  retention_in_days = var.flow_logs_retention_days
  kms_key_id        = aws_kms_key.flow_logs.arn

  tags = merge(var.tags, { Name = "${var.name_prefix}-flow-logs" })
}

data "aws_iam_policy_document" "flow_logs_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["vpc-flow-logs.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "flow_logs_write" {
  statement {
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
      "logs:DescribeLogGroups",
      "logs:DescribeLogStreams",
    ]
    resources = ["${aws_cloudwatch_log_group.flow_logs.arn}:*"]
  }
}

resource "aws_iam_role" "flow_logs" {
  name               = "${var.name_prefix}-flow-logs"
  assume_role_policy = data.aws_iam_policy_document.flow_logs_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "flow_logs" {
  name   = "write-flow-logs"
  role   = aws_iam_role.flow_logs.id
  policy = data.aws_iam_policy_document.flow_logs_write.json
}

resource "aws_flow_log" "this" {
  vpc_id                   = aws_vpc.this.id
  traffic_type             = "ALL"
  log_destination_type     = "cloud-watch-logs"
  log_destination          = aws_cloudwatch_log_group.flow_logs.arn
  iam_role_arn             = aws_iam_role.flow_logs.arn
  max_aggregation_interval = 600

  tags = merge(var.tags, { Name = "${var.name_prefix}-flow-log" })
}
