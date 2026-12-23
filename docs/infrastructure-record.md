# Infrastructure record

Short record of the AWS lab that hosted SecureWatch, captured on 23 December 2026 before the lab was shut down. The report describes the design. This is what was actually running.

| Host | Instance | Storage | Services |
|---|---|---|---|
| Wazuh server | m5.xlarge | 100 GiB gp3 | Wazuh 4.14.9 cluster: load balancer, master, worker, three indexers and dashboard. WireGuard. |
| Grafana server | t3.small | 20 GiB gp3 | Grafana 13.0.2 with the OpenSearch datasource plugin, the SecureWatch mini app and Caddy. |
| InternalTools server | m7i.xlarge | 50 GiB gp3 | Shuffle and DFIR-IRIS 2.4.29. No public address. |

All three ran Ubuntu 24.04 LTS and used Docker Engine with Compose. The storage was encrypted gp3 EBS.

## Network

The lab ran in the default VPC in `ap-southeast-1`, in one default subnet in `ap-southeast-1a`. The report describes a public and a private subnet. In the actual lab the InternalTools server stayed off the internet because it had no public IP.

The security groups allowed inbound traffic on the service ports only:

| Host | Ports |
|---|---|
| Wazuh server | 22, 443, 1514, 1515, 55000, 8443 and UDP 51820. Port 9200 only from the Grafana security group. |
| Grafana server | 22, 80, 443, 3000 and ICMP. |
| InternalTools server | 22, 443, 3001, 3443 and 8443. |

## Status

The lab was shut down on 23 December 2026. Its instances, volumes, network interfaces, security groups, key pair and Elastic IPs were removed. The account contained no other compute, storage, database or load balancing resources.
