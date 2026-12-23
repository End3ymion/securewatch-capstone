# SecureWatch infrastructure as code (EC2 layer)
#
# Reconstructed on 23 December 2026 from the captured AWS environment. The
# original build was made by hand in the console, so this code reproduces the
# resources that existed, not a deployment that was run from Terraform.
#
# What is covered: the three Ubuntu 24.04 hosts, their gp3 root volumes, the
# three security groups, the key pair, the two Elastic IPs, and the default VPC
# and subnet they used. Host-level configuration (Docker, Wazuh, Grafana,
# Shuffle and DFIR-IRIS) lives in ../host-config/ and was applied by hand.
#
# Not covered: the original IAM admin user, the AWS managed KMS key (aws/ebs) and the default
# VPC itself, which already existed.

data "aws_vpc" "default" {
  default = true
}

data "aws_subnet" "default" {
  vpc_id            = data.aws_vpc.default.id
  availability_zone = "${var.aws_region}a"
  default_for_az    = true
}

resource "aws_key_pair" "wazuh_server" {
  key_name   = var.key_name
  public_key = var.ssh_public_key

  tags = {
    Name = var.key_name
  }
}

# ---------------------------------------------------------------------------
# Security groups (names and rules match the 23 December 2026 inventory)
# ---------------------------------------------------------------------------

resource "aws_security_group" "wazuh" {
  name        = "launch-wizard-1"
  description = "${var.project_name} Wazuh manager, indexer, dashboard and WireGuard host"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Wazuh agent events"
    from_port   = 1514
    to_port     = 1514
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Wazuh agent enrollment"
    from_port   = 1515
    to_port     = 1515
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Wazuh API"
    from_port   = 55000
    to_port     = 55000
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Wazuh API from the Shuffle and IRIS host"
    from_port   = 55000
    to_port     = 55000
    protocol    = "tcp"
    cidr_blocks = ["${aws_instance.internal_tools.private_ip}/32"]
  }

  ingress {
    description = "Wazuh dashboard"
    from_port   = 8443
    to_port     = 8443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description     = "Wazuh indexer from Grafana"
    from_port       = 9200
    to_port         = 9200
    protocol        = "tcp"
    security_groups = [aws_security_group.grafana.id]
  }

  ingress {
    description = "WireGuard tunnel"
    from_port   = 51820
    to_port     = 51820
    protocol    = "udp"
    cidr_blocks = [var.public_cidr]
  }

  egress {
    description = "All outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "launch-wizard-1"
  }
}

resource "aws_security_group" "grafana" {
  name        = "grafana-sg"
  description = "${var.project_name} Grafana and customer super app host"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
  }

  ingress {
    description = "Grafana"
    from_port   = 3000
    to_port     = 3000
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "ICMP"
    from_port   = -1
    to_port     = -1
    protocol    = "icmp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "HTTPS (Caddy for the super app)"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  egress {
    description = "All outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "grafana-sg"
  }
}

resource "aws_security_group" "internal_tools" {
  name        = "launch-wizard-2"
  description = "${var.project_name} Shuffle and DFIR-IRIS host"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
  }

  ingress {
    description = "HTTPS (DFIR-IRIS)"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Shuffle backend and webhooks"
    from_port   = 3001
    to_port     = 3001
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Shuffle HTTPS frontend"
    from_port   = 3443
    to_port     = 3443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  ingress {
    description = "Host management"
    from_port   = 8443
    to_port     = 8443
    protocol    = "tcp"
    cidr_blocks = [var.public_cidr]
  }

  egress {
    description = "All outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "launch-wizard-2"
  }
}

# ---------------------------------------------------------------------------
# Hosts
# ---------------------------------------------------------------------------

resource "aws_instance" "wazuh" {
  ami                         = var.ami_id
  instance_type               = var.wazuh_instance_type
  subnet_id                   = data.aws_subnet.default.id
  vpc_security_group_ids      = [aws_security_group.wazuh.id]
  key_name                    = aws_key_pair.wazuh_server.key_name
  associate_public_ip_address = true

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.wazuh_volume_size
    iops                  = 3000
    throughput            = 125
    encrypted             = true
    delete_on_termination = true
  }

  tags = {
    Name = "SecureWatch-Wazuh-Server"
  }
}

resource "aws_instance" "grafana" {
  ami                         = var.ami_id
  instance_type               = var.grafana_instance_type
  subnet_id                   = data.aws_subnet.default.id
  vpc_security_group_ids      = [aws_security_group.grafana.id]
  key_name                    = aws_key_pair.wazuh_server.key_name
  associate_public_ip_address = true

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.grafana_volume_size
    iops                  = 3000
    throughput            = 125
    encrypted             = true
    delete_on_termination = true
  }

  tags = {
    Name = "SecureWatch-Grafana-Server"
  }
}

resource "aws_instance" "internal_tools" {
  ami                         = var.ami_id
  instance_type               = var.internal_tools_instance_type
  subnet_id                   = data.aws_subnet.default.id
  vpc_security_group_ids      = [aws_security_group.internal_tools.id]
  key_name                    = aws_key_pair.wazuh_server.key_name
  associate_public_ip_address = false

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.internal_tools_volume_size
    iops                  = 3000
    throughput            = 125
    encrypted             = true
    delete_on_termination = true
  }

  tags = {
    Name = "SecureWatch-InternalTools-Server"
  }
}

# ---------------------------------------------------------------------------
# Elastic IPs (the InternalTools host had none)
# ---------------------------------------------------------------------------

resource "aws_eip" "wazuh" {
  domain = "vpc"

  tags = {
    Name = "SecureWatch-Wazuh-Server"
  }
}

resource "aws_eip_association" "wazuh" {
  allocation_id = aws_eip.wazuh.id
  instance_id   = aws_instance.wazuh.id
}

resource "aws_eip" "grafana" {
  domain = "vpc"

  tags = {
    Name = "SecureWatch-Grafana-Server"
  }
}

resource "aws_eip_association" "grafana" {
  allocation_id = aws_eip.grafana.id
  instance_id   = aws_instance.grafana.id
}
