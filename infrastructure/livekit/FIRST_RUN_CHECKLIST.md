# First-run checklist: two external participants

Purpose: prove, on the real server, what has not been proven yet. Nothing in Communication & Meetings is to be
described as working until its row below is marked PASS with a date. Write FAIL with what you saw; do not skip rows.

People and devices:
1. HOST: an M4OS user, desktop Chrome or Edge, signed in to m4os.com.
2. GUEST A: someone in another country (ideally on Teams or Zoom for their daily work), desktop browser, on ordinary office or home internet, no M4OS account.
3. GUEST B: a phone on mobile data (not Wi-Fi), Chrome on Android or Safari on iPhone.
Optional GUEST C: a laptop on a corporate network or VPN, to prove the strict-firewall path.

## Before the call (about 10 minutes, by the owner)

| # | Step | Expect | Result |
|---|---|---|---|
| 0.1 | `bash check-server.sh rtc.m4os.com turn.m4os.com` | all PASS (UDP is not tested by this) | |
| 0.2 | Render `engineeringos-api` has the three LIVEKIT variables, API redeployed | deploy live | |
| 0.3 | Open `https://api.m4os.com/api/v1/meetings/status` while signed in (or via the app) | `configured: true` | |
| 0.4 | Merge approved and migration 125 applied (the owner's explicit "Merge") | meetings page opens, no error | |

## The call

| # | Who | Step | Expect | Result |
|---|---|---|---|---|
| 1 | HOST | Engineering tools, Communication & Meetings, Start now, allow microphone and camera | Join choices appear, then the room; own video and the mic indicator work | |
| 2 | HOST | Create guest link (24 h), copy it, send to Guest A and B by any messenger | Link starts with `https://m4os.com/m/` | |
| 3 | GUEST A | Open the link in the browser, type a name, Join as guest, allow mic and camera | Joins with no sign-in and no download; sees M4OS look, not another product | |
| 4 | HOST+A | Talk both ways for 2 minutes | Both hear and see each other; no echo with headphones | |
| 5 | GUEST B | Open the same link on the phone (mobile data), join | Joins; video and audio both ways | |
| 6 | HOST | Share a screen (a drawing or model) | A and B see it clearly and it reads at normal size | |
| 7 | GUEST A | Share a screen | Host and B see it (B on a phone can watch; phones cannot share, a browser limit) | |
| 8 | ALL | Send chat messages from three people | All see all messages | |
| 9 | HOST | Meeting page, People | A and B listed as Guest with "In the room" | |
| 10 | GUEST A | Turn camera off and on, mute and unmute | Others see the change quickly | |
| 11 | HOST | Remove GUEST B in People | B is disconnected within seconds; the link B used is now turned off, so B cannot walk back in with it | |
| 12 | HOST | Create a second link; open it in a private window; then Turn off the link; open it again in a new private window | First works; second shows "turned off by the host" | |
| 13 | HOST | End for everyone | All are disconnected; status Ended; duration shown; the first link now shows "meeting has ended" | |
| 14 | HOST | Meeting history | The meeting shows with start, duration, who joined and left | |
| 15 | OPTIONAL C | Join from a corporate network or VPN | Joins (this proves TURN over TLS). If it fails, note the network type | |

## Measurements to write down (during rows 4 to 8)

1. Server CPU: `htop` on the VPS. Expect well under 50% with 3 to 4 people.
2. Server traffic: the provider's bandwidth graph; note peak Mbps during screen share.
3. Quality: Guest A in another country, any freezing, delay in conversation, blurry screen share. Note the country and network.
4. Browser details if anything fails: Chrome address `chrome://webrtc-internals` and the console (F12) text.
5. Server logs: `cd /opt/livekit && sudo docker compose logs --since 30m livekit`.

## Decide afterwards

1. All rows PASS: the owner may decide to keep self-hosting and begin normal use.
2. Rows 3 to 8 fail only for far-away guests: consider the Dubai or another region, or a larger plan. Do not guess; use the measurements.
3. Row 14 fails but the call works: webhook problem. Check `livekit.yaml` webhook URL and `api.m4os.com` logs; calls still work meanwhile.
4. Any security surprise (a link works after it was turned off or the meeting ended, a guest sees project names): stop using guest links and report it.
