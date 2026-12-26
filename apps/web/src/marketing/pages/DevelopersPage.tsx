import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MarketingLayout } from '../MarketingLayout';
import { usePageMeta } from '../usePageMeta';
import { MARKETING_PAGES } from '../page-registry';
import {
  AI_CATALOG_PATH, API_CATALOG_PATH, HEALTH_URL, MCP_SERVER_CARD_URL, MCP_URL, OPENAPI_PATH, PUBLIC_API_BASE,
  PUBLIC_API_SKILL_PATH, API_ORIGIN,
} from '../agent-discovery';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/developers')!;
const STATUS_JSON_URL = `${API_ORIGIN}/api/v1/status`;

// Developer documentation, organised like the developer portals of Procore and Autodesk Platform Services:
// a quick start first, then authentication, the reference, webhooks, MCP and the machine-readable files.
// Every fact here describes something that exists in apps/api (public-api, webhooks, the global rate limit) and is
// kept in step by DevelopersPage.test.tsx. The Public API is read-only by design.

export const SECTIONS = [
  { id: 'quick-start', label: 'Quick start' },
  { id: 'authentication', label: 'Authentication' },
  { id: 'endpoints', label: 'Endpoints' },
  { id: 'responses', label: 'Responses and paging' },
  { id: 'errors', label: 'Errors' },
  { id: 'rate-limits', label: 'Rate limits' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'mcp', label: 'MCP for AI agents' },
  { id: 'files', label: 'OpenAPI and discovery' },
  { id: 'status', label: 'Status and support' },
] as const;

export const ENDPOINTS = [
  { method: 'GET', path: '/projects', returns: 'Projects the key can read', params: 'page, perPage (up to 100), search' },
  { method: 'GET', path: '/projects/{projectId}/captures', returns: 'Reality captures of a project', params: 'page, perPage' },
  { method: 'GET', path: '/projects/{projectId}/issues', returns: 'Issues of a project', params: 'page, perPage, openOnly, overdue' },
  { method: 'GET', path: '/projects/{projectId}/progress', returns: 'Progress report of a project', params: 'dateFrom, dateTo (default: the last 30 days)' },
] as const;

export const WEBHOOK_EVENTS = [
  { name: 'issue.created', when: 'An issue is raised', data: '{ issue }' },
  { name: 'issue.status_changed', when: 'An issue moves to another status', data: '{ issue, fromStatus, toStatus }' },
  { name: 'capture.uploaded', when: 'A photo, 360° image or video finishes processing', data: '{ captureId, projectId, captureType }' },
] as const;

export const ERRORS = [
  { status: '400', code: 'BAD_REQUEST', meaning: 'A query parameter is missing or not valid.' },
  { status: '401', code: 'API_KEY_MISSING', meaning: 'No X-API-Key header was sent.' },
  { status: '401', code: 'API_KEY_INVALID', meaning: 'The key is wrong, or it has been revoked.' },
  { status: '403', code: 'API_KEY_PROJECT_NOT_ALLOWED', meaning: 'The key is not allowed to read this project.' },
  { status: '404', code: '…_NOT_FOUND', meaning: 'The project or record does not exist for this company.' },
  { status: '429', code: 'TOO_MANY_REQUESTS', meaning: 'Slow down: more than 100 requests in a minute.' },
] as const;

const CURL = `curl -H "X-API-Key: $M4OS_API_KEY" \\
  "${PUBLIC_API_BASE}/projects?perPage=50"`;

const JS = `const res = await fetch("${PUBLIC_API_BASE}/projects?perPage=50", {
  headers: { "X-API-Key": process.env.M4OS_API_KEY },
});
const { data, meta } = await res.json();
console.log(\`\${meta.total} projects\`, data.map((p) => p.name));`;

const LIST_ENVELOPE = `{
  "data": [ { "id": "6f1c…", "name": "Yamm Beach Villas", … } ],
  "meta": { "page": 1, "perPage": 50, "total": 2, "totalPages": 1 },
  "error": null
}`;

const ERROR_ENVELOPE = `{
  "data": null,
  "error": {
    "code": "API_KEY_PROJECT_NOT_ALLOWED",
    "message": "This API key is not authorised for this project.",
    "requestId": "b3d9…"
  }
}`;

const WEBHOOK_BODY = `POST https://your-server.example.com/m4os-webhook
Content-Type: application/json
X-Webhook-Event: issue.status_changed
X-Webhook-Delivery: 0c7e5d1a-…
X-Webhook-Signature: sha256=5d41402abc4b2a76b9719d911017c592…

{ "event": "issue.status_changed", "data": { "issue": { … }, "fromStatus": "open", "toStatus": "pending_verification" } }`;

const VERIFY_NODE = `import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body exactly as received (a Buffer), before JSON parsing.
export function isFromM4OS(rawBody, signatureHeader, secret) {
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}`;

const VERIFY_PYTHON = `import hashlib, hmac

def is_from_m4os(raw_body: bytes, signature_header: str, secret: str) -> bool:
    expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header or "")`;

const MCP_CONFIG = `{
  "mcpServers": {
    "m4os": {
      "type": "http",
      "url": "${MCP_URL}",
      "headers": { "X-API-Key": "YOUR_M4OS_API_KEY" }
    }
  }
}`;

function CodeBlock({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: the text is still selectable */ }
  }
  return (
    <figure className="relative rounded-lg border border-ink-100/10 bg-base-950/70 my-4">
      <figcaption className="flex items-center justify-between gap-2 px-4 h-10 border-b border-ink-100/10 text-xs font-semibold text-ink-500">
        <span>{label}</span>
        <button type="button" onClick={copy} className="h-8 px-3 -mr-2 rounded-md text-ink-300 hover:text-ink-100 hover:bg-base-700 transition-colors" aria-label={`Copy ${label}`}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>
      <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-ink-100"><code>{code}</code></pre>
    </figure>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6 border-t border-ink-100/10 pt-10 first:border-0 first:pt-0">
      <h2 id={`${id}-h`} className="text-2xl font-bold tracking-tight text-ink-100 mb-4">
        <a href={`#${id}`} className="hover:text-blueprint">{title}</a>
      </h2>
      <div className="space-y-4 text-sm sm:text-base text-ink-300 leading-relaxed max-w-measure">{children}</div>
    </section>
  );
}

const C = ({ children }: { children: ReactNode }) => <code className="px-1.5 py-0.5 rounded bg-base-700 text-ink-100 text-[0.9em] break-words">{children}</code>;
const A = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} className="underline decoration-blueprint/60 underline-offset-4 hover:text-ink-100 break-all">{children}</a>;

function Table({ head, rows, caption }: { head: string[]; rows: ReactNode[][]; caption: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-ink-100/10 max-w-none">
      <table className="w-full text-sm text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-base-900 text-ink-500 text-xs uppercase tracking-wider">
          <tr>{head.map((h) => <th key={h} scope="col" className="px-4 py-3 font-bold whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-ink-100/10">
          {rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j} className="px-4 py-3 align-top text-ink-300">{cell}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

export default function DevelopersPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Developers</li>
        </ol>
      </nav>

      <header className="panel p-6 sm:p-10">
        <p className="eyebrow">Developers</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight">Build on M4OS</h1>
        <p className="mt-4 text-base sm:text-lg text-ink-300 leading-relaxed max-w-measure">
          Read your company’s projects, issues, reality captures and progress reports from your own systems, get a signed
          webhook the moment an issue changes, or connect an AI agent through MCP. The Public API is read-only.
        </p>
        <dl className="mt-8 grid gap-4 sm:grid-cols-3 text-sm">
          <div className="rounded-lg border border-ink-100/10 p-4"><dt className="text-ink-500 text-xs uppercase tracking-wider font-bold">Base URL</dt><dd className="mt-1 text-ink-100 break-all font-mono text-[13px]">{PUBLIC_API_BASE}</dd></div>
          <div className="rounded-lg border border-ink-100/10 p-4"><dt className="text-ink-500 text-xs uppercase tracking-wider font-bold">Auth</dt><dd className="mt-1 text-ink-100">Company API key in <span className="font-mono text-[13px]">X-API-Key</span></dd></div>
          <div className="rounded-lg border border-ink-100/10 p-4"><dt className="text-ink-500 text-xs uppercase tracking-wider font-bold">Format</dt><dd className="mt-1 text-ink-100">JSON over HTTPS, OpenAPI 3.1</dd></div>
        </dl>
      </header>

      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] items-start">
        <nav aria-label="On this page" className="lg:sticky lg:top-6">
          {/* A scrolling row of chips on phones, a list beside the text on wide screens. */}
          <ul className="flex lg:flex-col gap-2 overflow-x-auto pb-2 lg:pb-0 -mx-4 px-4 lg:mx-0 lg:px-0 [scrollbar-width:none]">
            {SECTIONS.map((s) => (
              <li key={s.id} className="shrink-0">
                <a href={`#${s.id}`} className="inline-flex lg:flex items-center h-10 px-4 rounded-full lg:rounded-lg border border-ink-100/10 lg:border-0 text-sm font-semibold text-ink-300 hover:text-ink-100 hover:bg-base-700 whitespace-nowrap transition-colors">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article className="panel p-5 sm:p-10 space-y-10 min-w-0">
          <Section id="quick-start" title="Quick start">
            <ol className="list-decimal pl-5 space-y-2">
              <li>A super admin of your company opens <strong className="text-ink-100">Company settings &gt; Public API keys</strong> in M4OS, creates a key and chooses the projects it may read. The key is shown once: copy it into your secret store.</li>
              <li>Send it in the <C>X-API-Key</C> header of every request.</li>
              <li>Read the first page of projects, then the issues, captures or progress of any project the key may read.</li>
            </ol>
            <CodeBlock label="Shell (curl)" code={CURL} />
            <CodeBlock label="JavaScript (Node 18 or later)" code={JS} />
          </Section>

          <Section id="authentication" title="Authentication">
            <p>Every request needs a company API key in the <C>X-API-Key</C> header. There is no anonymous access and no access across companies: a key only ever reads its own company’s data.</p>
            <p>Each key is limited to the projects chosen when it was created. Asking for any other project answers <C>403</C>. A super admin can revoke a key at any time in <strong className="text-ink-100">Company settings</strong>; a revoked key answers <C>401</C> straight away.</p>
            <p>Keep keys on your server. Never put one in a web page, a mobile app or a public repository.</p>
          </Section>

          <Section id="endpoints" title="Endpoints">
            <p>All paths are relative to <C>{PUBLIC_API_BASE}</C>. Every endpoint is <C>GET</C> and read-only.</p>
            <Table
              caption="Public API endpoints"
              head={['Method and path', 'Returns', 'Query parameters']}
              rows={ENDPOINTS.map((e) => [<span key="p" className="font-mono text-[13px] text-ink-100 whitespace-nowrap">{e.method} {e.path}</span>, e.returns, e.params])}
            />
            <p>The full schema of every response is in the <A href={OPENAPI_PATH}>OpenAPI file</A>.</p>
          </Section>

          <Section id="responses" title="Responses and paging">
            <p>Lists answer with the rows in <C>data</C> and the paging in <C>meta</C>. Ask for the next page with <C>page=2</C>, and up to 100 rows a page with <C>perPage</C>. A single record answers <C>{'{ "data": { … }, "error": null }'}</C>.</p>
            <CodeBlock label="A list response" code={LIST_ENVELOPE} />
          </Section>

          <Section id="errors" title="Errors">
            <p>An error answers with an HTTP status and a stable <C>code</C> you can test in your code, a message for people, and a <C>requestId</C> to quote if you contact support.</p>
            <CodeBlock label="An error response" code={ERROR_ENVELOPE} />
            <Table caption="Error codes" head={['Status', 'Code', 'Meaning']} rows={ERRORS.map((e) => [e.status, <span key="c" className="font-mono text-[13px] text-ink-100">{e.code}</span>, e.meaning])} />
          </Section>

          <Section id="rate-limits" title="Rate limits">
            <p>Each client may send up to <strong className="text-ink-100">100 requests a minute</strong>. Above that the API answers <C>429</C> until the minute is over. Page through large lists with <C>perPage=100</C> rather than many small requests, and back off and retry on a <C>429</C> or <C>5xx</C>.</p>
          </Section>

          <Section id="webhooks" title="Webhooks">
            <p>Instead of polling, M4OS can call your server when something happens. A super admin adds an endpoint (an HTTPS URL) and picks its events in <strong className="text-ink-100">Company settings &gt; Webhooks</strong>. The signing secret is shown once; it can be rotated there at any time.</p>
            <Table caption="Webhook events" head={['Event', 'Sent when', 'data']} rows={WEBHOOK_EVENTS.map((e) => [<span key="n" className="font-mono text-[13px] text-ink-100 whitespace-nowrap">{e.name}</span>, e.when, <span key="d" className="font-mono text-[13px]">{e.data}</span>])} />
            <p>Each delivery is a <C>POST</C> with a JSON body <C>{'{ "event", "data" }'}</C> and three headers: the event name, a delivery id (the same on every retry, so you can ignore repeats) and an HMAC-SHA256 signature of the raw body made with your secret.</p>
            <CodeBlock label="A delivery" code={WEBHOOK_BODY} />
            <p>Check the signature before you trust a delivery:</p>
            <CodeBlock label="Verify a signature (Node.js)" code={VERIFY_NODE} />
            <CodeBlock label="Verify a signature (Python)" code={VERIFY_PYTHON} />
            <p>Answer with any <C>2xx</C> status within 10 seconds. Anything else, or no answer, is retried up to 5 attempts in all, waiting longer each time (5 seconds, then 15, 35 and 75). Every attempt is listed under the endpoint in Company settings.</p>
          </Section>

          <Section id="mcp" title="MCP for AI agents">
            <p>The same read-only data is offered to AI agents as Model Context Protocol tools over Streamable HTTP at <C>{MCP_URL}</C>, with the same API key and the same project limits. Tools: <C>list_projects</C>, <C>list_captures</C>, <C>list_issues</C>, <C>get_progress_report</C>.</p>
            <CodeBlock label="MCP client configuration" code={MCP_CONFIG} />
            <p>The server card is at <A href={MCP_SERVER_CARD_URL}>{MCP_SERVER_CARD_URL}</A>.</p>
          </Section>

          <Section id="files" title="OpenAPI and discovery">
            <ul className="list-disc pl-5 space-y-2">
              <li>OpenAPI 3.1 description: <A href={OPENAPI_PATH}>{OPENAPI_PATH}</A></li>
              <li>API catalog (RFC 9727): <A href={API_CATALOG_PATH}>{API_CATALOG_PATH}</A></li>
              <li>AI catalog: <A href={AI_CATALOG_PATH}>{AI_CATALOG_PATH}</A></li>
              <li>Agent skill for the Public API: <A href={PUBLIC_API_SKILL_PATH}>{PUBLIC_API_SKILL_PATH}</A></li>
            </ul>
          </Section>

          <Section id="status" title="Status and support">
            <p>Live health of the platform is on the <Link to="/status" className="underline decoration-blueprint/60 underline-offset-4 hover:text-ink-100">status page</Link>, and as JSON at <C>{STATUS_JSON_URL}</C>. A plain health check for monitors is at <C>{HEALTH_URL}</C>.</p>
            <p>Questions about the API, or a need it does not cover yet: email <A href="mailto:mail@m4os.com">mail@m4os.com</A> with the <C>requestId</C> of any error.</p>
          </Section>
        </article>
      </div>
    </MarketingLayout>
  );
}
