# Terraform for the SecureWatch EC2 layer

This is a reconstruction of the AWS resources that existed on 23 December 2026, written from the captured environment. The original environment was built by hand in the console, so this code was never used to create it.

## What it creates

- The existing default VPC in `ap-southeast-1` and its default subnet in `ap-southeast-1a` are read through data sources rather than created.
- Three security groups with the same names and inbound rules as the account (`launch-wizard-1`, `grafana-sg`, `launch-wizard-2`).
- One key pair (`wazuh-server-key`) from a public key supplied in `terraform.tfvars`.
- Three Ubuntu 24.04 LTS instances with gp3 root volumes of 100, 20 and 50 GiB, encrypted with the default `aws/ebs` key.
- Two Elastic IPs, associated with the Wazuh and Grafana instances. InternalTools has no public address.

## What it does not cover

- Host configuration. Docker, Wazuh, Grafana, Shuffle, DFIR-IRIS and the mini app were installed by hand and are preserved in `../host-config/`.
- The original IAM admin user, the AWS managed KMS key and the default VPC itself, which already existed.

## Usage

```bash
cd infrastructure/terraform
cp terraform.tfvars.example terraform.tfvars
# replace CHANGE_ME_SSH_PUBLIC_KEY, and restrict admin_cidr
terraform init
terraform validate
terraform plan
```

Checks made during the capture: `terraform validate` succeeded, and `terraform plan` with the as-built values reported `11 to add, 0 to change, 0 to destroy`. Nothing was applied.

## Notes for a real deployment

- The as-built security groups allowed `0.0.0.0/0` on SSH and on the service ports. `admin_cidr` and `public_cidr` default to that so the code describes what existed. Set them to narrow ranges before any apply.
- `associate_public_ip_address` is true on the Wazuh and Grafana instances and false on InternalTools, matching the captured setup. The Elastic IPs take over the public addresses of the first two.
