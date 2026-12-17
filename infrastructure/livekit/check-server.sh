#!/usr/bin/env bash
# Run from your own computer after setup: bash check-server.sh rtc.m4os.com turn.m4os.com
# It checks DNS, the HTTPS certificate and that the TCP ports answer. It cannot test UDP media; the first real
# meeting (FIRST_RUN_CHECKLIST.md) does that.
set -u
RTC="${1:?usage: check-server.sh <rtc-domain> <turn-domain>}"; TURN="${2:?usage: check-server.sh <rtc-domain> <turn-domain>}"
ok() { printf 'PASS  %s\n' "$1"; }; bad() { printf 'FAIL  %s\n' "$1"; fail=1; }; fail=0
ip1=$(dig +short "$RTC" | tail -1); ip2=$(dig +short "$TURN" | tail -1)
[ -n "$ip1" ] && ok "$RTC resolves to $ip1" || bad "$RTC does not resolve"
[ -n "$ip2" ] && ok "$TURN resolves to $ip2" || bad "$TURN does not resolve"
[ "$ip1" = "$ip2" ] && ok "both names point to the same server" || bad "the two names point to different addresses"
code=$(curl -s -o /dev/null -m 10 -w "%{http_code}" "https://$RTC/"); case "$code" in 2*) ok "https://$RTC/ answers $code with a valid certificate";; 000) bad "https://$RTC/ gave no secure answer (certificate or DNS problem)";; *) printf "WARN  https://%s/ answered %s (HTTPS works; confirm LiveKit is running: docker compose logs livekit)\n" "$RTC" "$code";; esac
exp=$(echo | openssl s_client -connect "$RTC:443" -servername "$RTC" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null)
[ -n "$exp" ] && ok "certificate $exp" || bad "could not read the certificate"
exp2=$(echo | openssl s_client -connect "$TURN:443" -servername "$TURN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null)
[ -n "$exp2" ] && ok "TURN over TLS on 443: certificate $exp2" || bad "TURN domain on 443 gave no certificate"
for p in 7881; do (exec 3<>"/dev/tcp/$ip1/$p") 2>/dev/null && ok "TCP $p open" || bad "TCP $p closed (check ufw and the provider firewall)"; done
echo "Not testable here: UDP 3478 and 50000-60000. A first meeting with a guest on mobile data proves them."
exit $fail
