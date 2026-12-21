#!/usr/bin/env bash
# Opens only what LiveKit, Caddy and SSH need on an Ubuntu VPS. Run once with sudo.
# Review the table in README.md section 5 first. Open the same ports in the provider's firewall panel if it has one.
set -euo pipefail
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp    comment 'ssh'
ufw allow 80/tcp    comment 'certificates'
ufw allow 443/tcp   comment 'https, signalling, turn over tls'
ufw allow 7881/tcp  comment 'webrtc over tcp'
ufw allow 3478/udp  comment 'turn udp'
ufw allow 50000:60000/udp comment 'webrtc media'
ufw --force enable
ufw status verbose
