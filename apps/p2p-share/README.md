# M4OS Share

Browser-to-browser file transfer with an embeddable widget. The sender picks
files and gets a link; the receiver opens it and the files stream directly
between the two browsers over WebRTC. Nothing is uploaded or stored, there is
no size limit, and the transfer is end-to-end encrypted.

## How it works

1. **Sender** picks files. The browser generates a room id and a 128-bit key and
   builds the link `https://share.m4os.com/r/<room>#<key>`.
2. **Receiver** opens the link. Both browsers join the room on the signaling
   server (Server-Sent Events down, `POST` up) and exchange a WebRTC offer,
   answer and ICE candidates.
3. A WebRTC data channel opens. The sender streams files in 64 KB chunks with
   back-pressure; the receiver writes them to disk (Chromium) or assembles a
   Blob and saves it.

### Security

1. The `#key` fragment is never sent to any server (browsers do not transmit
   fragments). It is also removed from the receiver's address bar once loaded.
2. Every signaling message is AES-GCM encrypted with that key. The server
   relays opaque ciphertext and can neither read nor forge the handshake.
3. The DTLS certificate fingerprints sit inside that encrypted handshake, so the
   data channel is authenticated end to end. A compromised signaling server or
   TURN relay cannot read or alter files.
4. Per-peer tokens, per-IP rate limits, a 64 KB message cap, a strict CSP,
   `Referrer-Policy: no-referrer`, and `frame-ancestors` limited to
   `EMBED_ALLOWED_ORIGINS`.

## Run locally

```bash
cd apps/p2p-share
node server.js                 # http://localhost:8080
pnpm test                      # unit + HTTP signaling tests (run in CI)
NODE_PATH=$(npm root -g) node test/e2e.browser.mjs   # real 2-browser transfer
```

There are no runtime dependencies (Node 22 built-ins only).

## Embed on m4os.com

### Script tag (any page)

```html
<div data-m4os-share data-theme="dark"></div>
<script src="https://share.m4os.com/embed.js" async></script>
```

Optional attributes: `data-theme` (`dark` | `light`), `data-accent` (hex, no
`#`), `data-min-height`, and `data-receive-base` (see below).

### Keep receivers on your own domain

Set `data-receive-base="https://m4os.com/share"` and put the same snippet on
that page. Share links then look like `https://m4os.com/share#m4s=<room>.<key>`,
and the widget on that page opens in receive mode automatically. The origin must
be listed in `EMBED_ALLOWED_ORIGINS`.

### React (apps/web)

```tsx
import { useEffect, useRef } from 'react';

export function ShareWidget({ theme = 'dark' }: { theme?: 'dark' | 'light' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const mount = () => (window as any).M4OSShare.mount(el, { theme, receiveBase: 'https://m4os.com/share' });
    if ((window as any).M4OSShare) { const h = mount(); return () => h.destroy(); }
    const s = Object.assign(document.createElement('script'), { src: 'https://share.m4os.com/embed.js', async: true });
    let h: any;
    s.onload = () => { h = mount(); };
    document.head.append(s);
    return () => h?.destroy();
  }, [theme]);
  return <div ref={ref} />;
}
```

### Events for platform integration

The container element emits DOM events, for example to log a transfer against a
project record:

```js
el.addEventListener('m4os-share:transfer-complete', (e) => console.log(e.detail));
```

| Event | Detail |
|---|---|
| `m4os-share:share-created` | `{ url, files: [{ name, size }] }` |
| `m4os-share:peer-connected` | `{}` |
| `m4os-share:files-offered` | `{ files }` (receiver side) |
| `m4os-share:transfer-complete` | `{ role, name?, size? }` |
| `m4os-share:error` | `{ message }` |

## Deploy (Render)

The `m4os-share` service is declared in the root `render.yaml`. After the
Blueprint sync:

1. Add the custom domain `share.m4os.com` to the service and create the DNS
   CNAME Render shows.
2. Keep it at **one instance**: rooms are held in memory.
3. Configure a TURN relay (strongly recommended, see below).

### Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Listen port (Render sets it) |
| `EMBED_ALLOWED_ORIGINS` | m4os.com, www, app | Origins allowed to iframe the widget and to be a `receive-base` |
| `STUN_URLS` | Google + Cloudflare | Comma-separated STUN URLs |
| `TURN_URLS` | none | Comma-separated `turn:`/`turns:` URLs |
| `TURN_SECRET` | none | coturn `use-auth-secret` secret; the server issues 6-hour credentials |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | none | Static TURN credentials (alternative) |
| `TRUST_PROXY` | off | `1` behind Render's proxy so rate limits see real client IPs |

### Why TURN matters

Direct connections fail for roughly 10 to 15 percent of users (corporate or
site networks with symmetric NAT, some mobile carriers). A TURN server relays
the already-encrypted traffic for those cases. Options: self-hosted coturn on a
small VM (use `TURN_SECRET`), or a managed provider such as Cloudflare Calls
TURN, Twilio or Metered (use static credentials).

## Limits

1. The sender's tab must stay open for the whole transfer; the link dies with it.
2. Receiving very large files (multiple GB) in Safari or Firefox buffers in RAM.
   Chromium on a full page streams straight to disk via the save dialog.
3. Up to 20 receivers can download from one share at the same time.
