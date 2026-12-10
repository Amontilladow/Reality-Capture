// Renders an email's HTML. The message is untrusted: it is shown only inside an iframe with
// an EMPTY sandbox (no scripts, no forms, no same-origin access, no popups, no top navigation)
// and a CSP that blocks every network request, so remote images/trackers/fonts never load and
// nothing in the message can reach the app or its tokens. Links inside a message do not open (the
// sandbox has no popup permission); this is deliberate, so a phishing link cannot be clicked by accident.
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

function buildSrcDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>body{font:14px/1.5 system-ui,sans-serif;margin:12px;color:#18181b;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style></head><body>${html}</body></html>`;
}

export function MailBody({ html, text }: { html: string | null; text: string | null }) {
  if (html) {
    return (
      <iframe
        title="Message content"
        sandbox=""
        srcDoc={buildSrcDoc(html)}
        referrerPolicy="no-referrer"
        className="w-full min-h-[420px] h-[60vh] rounded-lg border border-base-600 bg-white"
      />
    );
  }
  return <pre className="whitespace-pre-wrap break-words text-sm text-ink-100 font-sans">{text ?? ''}</pre>;
}
