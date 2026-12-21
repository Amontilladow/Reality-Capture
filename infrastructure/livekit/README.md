# Self-hosted LiveKit for M4OS Communication & Meetings

LiveKit is the video and audio engine behind Communication & Meetings. It runs on its own small server (a VPS),
never on Render (Render has no UDP). Nothing here is run by the build or by Render. A person follows this once.

STATUS: written from LiveKit's official documentation and checked for consistency with the M4OS code.
It has NOT been run on a real server yet. Treat the first run as a test and use FIRST_RUN_CHECKLIST.md.

## 1. What you are building

One VPS running three things in Docker: LiveKit server (video, audio, built-in TURN relay), Caddy (free automatic
HTTPS certificates), Redis (comes with LiveKit's generated setup). Two DNS names point at the VPS:

1. `rtc.m4os.com`  (the address M4OS puts in `LIVEKIT_URL`, as `wss://rtc.m4os.com`)
2. `turn.m4os.com` (the relay address for guests behind strict firewalls)

You can use other names; keep the same shape. Use subdomains of your own domain only.

## 2. Server sizing (see the cost assessment in the Project docs)

Minimum practical: 2 vCPU, 4 GB RAM, 40 GB disk, Ubuntu 24.04 LTS, public IPv4, at least 1 TB monthly traffic
(20 TB on Hetzner EU plans). 2 GB RAM works for a test. Prefer a location close to most participants.

## 3. One-time setup

1. Create the VPS. Add your SSH key. Note its public IPv4 address.
2. DNS: create two `A` records, `rtc` and `turn`, both pointing to that IPv4 address. Wait until
   `dig +short rtc.m4os.com` and `dig +short turn.m4os.com` print the address. (Caddy cannot get certificates before this.)
3. Log in and secure the server (as root, once):
   ```
   apt update && apt -y upgrade && apt -y install ufw unattended-upgrades
   adduser --disabled-password --gecos "" m4os && usermod -aG sudo m4os
   mkdir -p /home/m4os/.ssh && cp ~/.ssh/authorized_keys /home/m4os/.ssh/ && chown -R m4os:m4os /home/m4os/.ssh
   sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
   systemctl restart ssh
   ```
   Keep your current session open and confirm you can log in as `m4os` in a second window before closing it.
4. Firewall: copy `firewall.sh` to the server and run `sudo bash firewall.sh`. It opens only the ports in section 5.
   Also open the same ports in the provider's own firewall panel if it has one.
5. Generate the LiveKit configuration with LiveKit's own tool (on your own computer, needs Docker):
   ```
   docker pull livekit/generate
   docker run --rm -it -v$PWD:/output livekit/generate
   ```
   Answers: choose "self-hosting" / VM; main domain `rtc.m4os.com`; TURN domain `turn.m4os.com`; do NOT enable
   Egress (recording) or Ingress; choose the latest version. It writes a folder named after the domain with
   `docker-compose.yaml`, `livekit.yaml`, `caddy.yaml`, `redis.conf` and an `init_script.sh` or cloud-init file,
   and prints an API key and API secret. COPY THE KEY AND SECRET INTO YOUR PASSWORD MANAGER NOW. They are also
   in `livekit.yaml`. Never commit that folder to Git.
6. Add the M4OS settings to the generated `livekit.yaml`: merge the blocks in `livekit-m4os-overrides.yaml`
   (webhook and room limits). Replace `API_KEY_HERE` with the generated key name (the left side under `keys:`).
7. Copy the folder to the server and run the generated `init_script.sh` as root (`sudo ./init_script.sh`).
   It installs Docker, puts the files in `/opt/livekit`, and creates a service: `systemctl status livekit-docker`.
8. Check from your computer: `bash check-server.sh rtc.m4os.com turn.m4os.com` (see below for what it checks).

## 4. Connect M4OS (the owner does this; nothing here changes production by itself)

1. Render dashboard, service `engineeringos-api`, Environment, add:
   `LIVEKIT_URL` = `wss://rtc.m4os.com`, `LIVEKIT_API_KEY` = the key, `LIVEKIT_API_SECRET` = the secret.
2. Save and let the API redeploy. `GET /api/v1/meetings/status` now answers `{"configured": true}`.
3. The webhook is already in `livekit.yaml` from step 6: `https://api.m4os.com/api/v1/webhooks/livekit`.
4. Run FIRST_RUN_CHECKLIST.md.

## 5. Ports (what the firewall opens, and why)

| Port | Protocol | Purpose |
|---|---|---|
| 22 | TCP | SSH (restrict to your own IP if it is fixed) |
| 80 | TCP | Certificate issuance and renewal (Caddy) |
| 443 | TCP | HTTPS and secure signalling; also TURN over TLS, which gets through strict corporate firewalls |
| 7881 | TCP | Media over TCP when UDP is blocked |
| 3478 | UDP | TURN/UDP (also acts as STUN) |
| 50000-60000 | UDP | Media (LiveKit's default range) |

LiveKit's documentation also lists a single-port option (UDP 7882) that replaces the 50000-60000 range. The
generated files use LiveKit's defaults; leave them unless the provider limits open ranges.

## 6. Operating it

1. Logs: `cd /opt/livekit && sudo docker compose logs -f livekit` (or `docker-compose`, whichever the script installed).
2. Restart: `sudo systemctl restart livekit-docker`. Restarting ends any meeting in progress; do it between meetings.
3. Upgrade: edit `/opt/livekit/docker-compose.yaml`, set the livekit image to a specific
   `livekit/livekit-server:v<version>`, then `sudo systemctl restart livekit-docker`. Test with one meeting.
4. Watch the first real meetings: `docker stats` and `htop` (CPU), provider bandwidth graph. See the sizing notes.
5. Backups: nothing is stored on this server that cannot be recreated (no recordings, no database of record).
   Keep the generated config folder, the key and the secret in the password manager. A rebuild takes about 30 minutes.
6. Rotating the secret: generate a new key pair, update `livekit.yaml` and Render together, restart both. Meetings end.
7. Stop paying: delete the VPS and the two DNS records. M4OS then answers "not configured" after you clear the variables.

## 7. Not included on purpose

Recording (Egress), phone dial-in (SIP), streaming in (Ingress), several servers. All add cost and work and are
not needed for 2 to 3 small meetings. See the assessment before enabling any of them.
