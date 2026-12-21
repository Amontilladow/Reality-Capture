# Self-hosted LiveKit: sizing, bandwidth, TURN and monthly cost

Basis: 2 to 3 simultaneous meetings, 4 to 6 people each, camera + microphone + screen share, guests in several countries.
Prices are list prices found in June to December 2026 from third-party comparisons, in EUR or USD as published, before VAT.
They change often. VERIFY ON THE PROVIDER'S ORDER PAGE BEFORE BUYING. Figures marked "estimate" are my arithmetic, not measurements.

## 1. Minimum practical server

1. 2 vCPU, 4 GB RAM, 40 GB disk, Ubuntu 24.04, one public IPv4. (LiveKit's minimum is 1 vCPU/512 MB; 2 GB RAM is enough for a trial.)
2. The server forwards video; it does not decode it. It runs out of bandwidth before it runs out of CPU.
3. Estimate: one 6-person meeting sends about 15 Mbps typical, 30 Mbps worst case. Three at once: about 45 Mbps typical, 90 Mbps worst case.
   A 1 Gbps port is ample. Bandwidth totals matter more than speed: estimate 0.8 to 1.6 TB per month at about 120 meeting-hours.
4. Phones can watch a screen share but cannot start one (iOS Safari and Android Chrome limitation).

## 2. TURN (for guests behind firewalls)

TURN is built into the LiveKit server. It needs no extra service and no extra cost. It needs a second DNS name,
UDP 3478, and TCP 443 (shared with HTTPS by the generated Caddy layer-4 setup). Strict corporate networks usually
only allow 443, so the relay over 443 is what makes consultant and subcontractor networks work. Relayed media uses the
same server bandwidth; it is already inside the estimate above.

## 3. Options compared (monthly)

| Option | Spec | Price | Included traffic | Notes |
|---|---|---|---|---|
| Hetzner CX33 (EU) | 4 vCPU / 8 GB | about EUR 8.5 | 20 TB | Best value. Check availability: some CX plans were out of stock in autumn 2026. |
| Hetzner CPX22 (EU) | 2 vCPU / 4 GB | about EUR 19.5 to 20 | 20 TB | Dedicated-style AMD plan, stock was available. |
| Hetzner CPX32 (EU) | 4 vCPU / 8 GB | about EUR 35.5 | 20 TB | Headroom option. |
| Hetzner (Singapore) CPX22 | 2 / 4 | about EUR 26.5 | 0.5 TB | Allowance too small for steady use. |
| Vultr / Linode | 2 / 4 / 80 GB | about USD 18 | about 3 to 4 TB | Dubai-adjacent regions exist (check Vultr). |
| DigitalOcean | 2 / 4 / 80 GB | about USD 24 | 4 TB | Simple, pricier. |
| OVH VPS-1 | 2 vCore / 4 GB | about USD 5 to 6.5 | generous | Cheap; confirm bandwidth terms. |
| EDIS (Dubai, Equinix DX1) | KVM basic | about EUR 17 | about 1 TB | Closest to the UAE team; confirm RAM and traffic. |
| LiveKit Cloud Build (free) | hosted | USD 0 | 5,000 WebRTC min, 50 GB | Testing only. Ship plan is USD 50 per month plus overage. NOT enabled; needs your approval. |

## 4. Recommendation

1. Primary: Hetzner CPX22 (2 vCPU/4 GB), EU location (Germany or Finland), about EUR 20 per month. Reason: 20 TB included, so bandwidth is never a billing surprise, and it is simple to run.
   Cheaper alternative with the same traffic: CX33 at about EUR 8.5 if it is orderable.
2. Latency: EU to UAE adds roughly 100 ms or more to each direction (estimate, measure it). Fine for meetings, noticeable in lively discussion.
   If the first-run test shows the UAE team is not happy, move the same configuration to a Dubai-based VPS. The deployment files do not change, only the IP and DNS.
3. Do not buy yearly or add backups, floating IPs, or load balancers. None are needed.

## 5. Monthly cost estimate

| Item | Cost |
|---|---|
| VPS (CPX22, or CX33 if available) | EUR 8.5 to 20 |
| IPv4 address (if billed separately) | EUR 0.50 |
| Traffic | EUR 0 (20 TB included; estimate use 1 to 2 TB) |
| TURN | EUR 0 (inside LiveKit) |
| TLS certificates | EUR 0 (Let's Encrypt via Caddy) |
| Domain | EUR 0 extra (subdomains of m4os.com) |
| LiveKit software | EUR 0 (Apache-2.0) |
| Recording | EUR 0 (disabled) |
| **Total** | **about EUR 9 to 21 per month** (about USD 10 to 23) |

If recording is enabled later: LiveKit Egress needs about 2 to 4 vCPU and 4 GB per concurrent recording, on its own server,
plus storage (S3-compatible, e.g. Cloudflare R2 or Hetzner storage). Estimate EUR 15 to 40 per month more, plus storage.
Not built, not needed now.

## 6. Reasons to move up later

1. More than about 4 simultaneous 6-person meetings: use CPX32 or two servers.
2. CPU consistently above 60% during meetings: next size up.
3. Guests in Asia or Americas reporting poor quality: add a second region only then; LiveKit supports it, it adds cost.
