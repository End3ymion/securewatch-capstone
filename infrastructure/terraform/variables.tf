variable "aws_region" {
  description = "AWS region that holds the default VPC used by the build."
  type        = string
  default     = "ap-southeast-1"
}

variable "project_name" {
  description = "Prefix used for tagging and for security group descriptions."
  type        = string
  default     = "securewatch"
}

variable "ami_id" {
  description = "Ubuntu 24.04 LTS amd64 image recorded in the as-built inventory on 23 December 2026."
  type        = string
  default     = "ami-0080f2c6aa4e378b7"
}

variable "key_name" {
  description = "EC2 key pair name that was used to reach all three hosts."
  type        = string
  default     = "wazuh-server-key"
}

variable "ssh_public_key" {
  description = "Public half of the key pair. The private key never belongs in this repository."
  type        = string
  # No default. Put your public key in terraform.tfvars, for example
  # ssh_public_key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... you@workstation"
}

variable "admin_cidr" {
  description = "Source allowed to reach SSH on the three hosts. The as-built build allowed 0.0.0.0/0, which is preserved as the default and should be restricted for any new deployment."
  type        = string
  default     = "0.0.0.0/0"
}

variable "public_cidr" {
  description = "Source allowed to reach the service ports (Wazuh intake 1514 and 1515, WireGuard 51820, dashboards, Shuffle and IRIS). The as-built build allowed 0.0.0.0/0."
  type        = string
  default     = "0.0.0.0/0"
}

variable "wazuh_instance_type" {
  description = "Instance type of the Wazuh server."
  type        = string
  default     = "m5.xlarge"
}

variable "grafana_instance_type" {
  description = "Instance type of the Grafana server."
  type        = string
  default     = "t3.small"
}

variable "internal_tools_instance_type" {
  description = "Instance type of the InternalTools server."
  type        = string
  default     = "m7i.xlarge"
}

variable "wazuh_volume_size" {
  description = "Root volume size in GiB for the Wazuh host, grown from 50 GiB during the project."
  type        = number
  default     = 100
}

variable "grafana_volume_size" {
  description = "Root volume size in GiB for the Grafana host."
  type        = number
  default     = 20
}

variable "internal_tools_volume_size" {
  description = "Root volume size in GiB for the Shuffle and DFIR-IRIS host."
  type        = number
  default     = 50
}
