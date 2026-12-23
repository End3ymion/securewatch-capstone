output "region" {
  description = "AWS region of the build."
  value       = var.aws_region
}

output "instance_ids" {
  description = "Instance ids of the three hosts."
  value = {
    wazuh          = aws_instance.wazuh.id
    grafana        = aws_instance.grafana.id
    internal_tools = aws_instance.internal_tools.id
  }
}

output "private_ips" {
  description = "Private addresses of the three hosts."
  value = {
    wazuh          = aws_instance.wazuh.private_ip
    grafana        = aws_instance.grafana.private_ip
    internal_tools = aws_instance.internal_tools.private_ip
  }
}

output "public_ips" {
  description = "Elastic IPs of the Wazuh and Grafana hosts. InternalTools has no public address."
  value = {
    wazuh   = aws_eip.wazuh.public_ip
    grafana = aws_eip.grafana.public_ip
  }
}

output "security_group_ids" {
  description = "Security groups created for the three tiers."
  value = {
    wazuh          = aws_security_group.wazuh.id
    grafana        = aws_security_group.grafana.id
    internal_tools = aws_security_group.internal_tools.id
  }
}
