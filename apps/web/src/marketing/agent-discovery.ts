// Agent discovery documents for www.m4os.com (isitagentready.com checks).
//
// Pure string/JSON builders, written into dist/ at build time by
// scripts/prerender.mjs, the same way robots.txt and sitemap.xml are.
//
// Everything here describes something that really exists and is public by
// design: the read-only, API-key Public API (apps/api/src/modules/public-api),
// its MCP endpoint (same keys, same data, same project scoping), the API
// health check and the public marketing pages. Nothing here lists a tenant,
// a project or any other customer data, and nothing grants access: every
// API and MCP call still needs a company's own API key.

import { BRAND_NAME, SITE_URL } from './page-registry';

export const API_ORIGIN = 'https://api.m4os.com';
export const PUBLIC_API_BASE = `${API_ORIGIN}/api/v1/public-api`;
export const MCP_URL = `${API_ORIGIN}/api/v1/mcp`;
export const MCP_SERVER_CARD_URL = `${MCP_URL}/server-card`;
export const HEALTH_URL = `${API_ORIGIN}/api/v1/health`;

export const API_CATALOG_PATH = '/.well-known/api-catalog';
export const AI_CATALOG_PATH = '/.well-known/ai-catalog.json';
export const AGENT_SKILLS_INDEX_PATH = '/.well-known/agent-skills/index.json';
export const PUBLIC_API_SKILL_NAME = 'm4os-public-api';
export const PUBLIC_API_SKILL_PATH = `/.well-known/agent-skills/${PUBLIC_API_SKILL_NAME}/SKILL.md`;
export const OPENAPI_PATH = '/openapi/public-api.json';

/**
 * Content Signals (contentsignals.org): the same three policies robots.txt
 * already states in words. Search indexing yes, answering a person's question
 * (AI input / retrieval) yes, model training no.
 */
export const CONTENT_SIGNAL = 'ai-train=no, search=yes, ai-input=yes';

/** Paths every non-training crawler may fetch (robots.txt Allow rules). */
export const AGENT_DISCOVERY_PATHS = ['/.well-known/', '/openapi/'];

/** RFC 8288 Link header for the home page. One header, comma-separated. */
export function buildHomeLinkHeader(): string {
  return [
    `<${API_CATALOG_PATH}>; rel="api-catalog"`,
    `<${AI_CATALOG_PATH}>; rel="ai-catalog"`,
    `<${PUBLIC_API_SKILL_PATH}>; rel="service-doc"; type="text/markdown"`,
    `<${OPENAPI_PATH}>; rel="service-desc"; type="application/vnd.oai.openapi+json"`,
  ].join(', ');
}

// ---- RFC 9727 API catalog -------------------------------------------------

export function buildApiCatalog(): string {
  const doc = {
    linkset: [
      {
        anchor: PUBLIC_API_BASE,
        'service-desc': [{ href: `${SITE_URL}${OPENAPI_PATH}`, type: 'application/vnd.oai.openapi+json' }],
        'service-doc': [{ href: `${SITE_URL}${PUBLIC_API_SKILL_PATH}`, type: 'text/markdown' }],
        status: [{ href: HEALTH_URL, type: 'application/json' }],
      },
      {
        anchor: MCP_URL,
        'service-desc': [{ href: MCP_SERVER_CARD_URL, type: 'application/mcp-server-card+json' }],
        'service-doc': [{ href: `${SITE_URL}${PUBLIC_API_SKILL_PATH}`, type: 'text/markdown' }],
        status: [{ href: HEALTH_URL, type: 'application/json' }],
      },
    ],
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// ---- OpenAPI description of the Public API -------------------------------
//
// Hand-written because Swagger is switched off in production (main.ts). Keep
// in step with public-api.controller.ts; agent-discovery.test.ts checks that
// every route in that controller is listed here and nothing else is.

const uuidParam = (name: string, description: string) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', format: 'uuid' },
});
const pageParams = [
  { name: 'page', in: 'query', required: false, description: 'Page number, from 1.', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'perPage', in: 'query', required: false, description: 'Rows per page (at most 100).', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
];
const listResponse = (what: string) => ({
  '200': {
    description: `A page of ${what}.`,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ListEnvelope' } } },
  },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
});

export const OPENAPI_OPERATIONS = [
  'GET /projects',
  'GET /projects/{projectId}/captures',
  'GET /projects/{projectId}/issues',
  'GET /projects/{projectId}/progress',
] as const;

export function buildOpenApi(): string {
  const projectId = uuidParam('projectId', 'A project the API key is allowed to read.');
  const doc = {
    openapi: '3.1.0',
    info: {
      title: `${BRAND_NAME} Public API`,
      version: '1.0.0',
      description:
        'Read-only API for external integrations. Every request needs a company API key in the X-API-Key header. ' +
        "A key only reads its own company's data, and a project-scoped key only the projects it was given. " +
        'A super admin creates keys in M4OS under Company settings > Public API keys.',
    },
    servers: [{ url: PUBLIC_API_BASE }],
    security: [{ apiKey: [] }],
    paths: {
      '/projects': {
        get: {
          operationId: 'listProjects',
          summary: 'List the projects this API key can read',
          parameters: [
            ...pageParams,
            { name: 'search', in: 'query', required: false, description: 'Filter by project name or code.', schema: { type: 'string' } },
          ],
          responses: listResponse('projects'),
        },
      },
      '/projects/{projectId}/captures': {
        get: {
          operationId: 'listCaptures',
          summary: 'List reality captures (photos, 360° photos, video) for a project',
          parameters: [projectId, ...pageParams],
          responses: listResponse('captures'),
        },
      },
      '/projects/{projectId}/issues': {
        get: {
          operationId: 'listIssues',
          summary: 'List issues for a project',
          parameters: [
            projectId,
            ...pageParams,
            { name: 'openOnly', in: 'query', required: false, description: 'Only issues that are still open.', schema: { type: 'boolean' } },
            { name: 'overdue', in: 'query', required: false, description: 'Only issues past their due date.', schema: { type: 'boolean' } },
          ],
          responses: listResponse('issues'),
        },
      },
      '/projects/{projectId}/progress': {
        get: {
          operationId: 'getProgress',
          summary: 'Get the live progress report for a project (default: the last 30 days)',
          parameters: [
            projectId,
            { name: 'dateFrom', in: 'query', required: false, description: 'Start of the window (ISO 8601).', schema: { type: 'string', format: 'date-time' } },
            { name: 'dateTo', in: 'query', required: false, description: 'End of the window (ISO 8601). Defaults to now.', schema: { type: 'string', format: 'date-time' } },
          ],
          responses: {
            '200': {
              description: 'The progress report.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemEnvelope' } } },
            },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '403': { $ref: '#/components/responses/Forbidden' },
            '404': { description: 'No such project in this company.' },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        PageMeta: {
          type: 'object',
          properties: {
            page: { type: 'integer' },
            perPage: { type: 'integer' },
            total: { type: 'integer' },
            totalPages: { type: 'integer' },
          },
        },
        ListEnvelope: {
          type: 'object',
          required: ['data', 'meta', 'error'],
          properties: {
            data: { type: 'array', items: { type: 'object', additionalProperties: true } },
            meta: { $ref: '#/components/schemas/PageMeta' },
            error: { type: 'null' },
          },
        },
        ItemEnvelope: {
          type: 'object',
          required: ['data', 'error'],
          properties: { data: { type: 'object', additionalProperties: true }, error: { type: 'null' } },
        },
      },
      responses: {
        Unauthorized: { description: 'The X-API-Key header is missing, or the key is invalid or revoked.' },
        Forbidden: { description: 'The API key is not allowed to read this project.' },
      },
    },
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// ---- Agent skill: how to use the Public API and its MCP endpoint ---------

export function buildPublicApiSkillMd(): string {
  return `---
name: ${PUBLIC_API_SKILL_NAME}
description: Read M4OS construction project data (projects, reality captures, issues, progress reports) through the read-only M4OS Public API or its MCP endpoint, with a company API key.
---

# M4OS Public API

M4OS is an engineering operations platform for construction companies. Its
Public API is **read-only** and lets an integration read the projects,
reality captures, issues and progress reports of one company.

## Access

- Every request needs a company API key in the \`X-API-Key\` header.
- A super admin of the company creates keys in M4OS under
  **Company settings > Public API keys**. There is no public or anonymous access.
- A key only ever reads its own company's data. A project-scoped key reads
  only the projects it was given; other projects answer 403.

## REST endpoints

Base URL: \`${PUBLIC_API_BASE}\` (OpenAPI description: ${SITE_URL}${OPENAPI_PATH})

| Method and path | What it returns |
| --- | --- |
| \`GET /projects\` | Projects the key can read (\`page\`, \`perPage\` up to 100, \`search\`) |
| \`GET /projects/{projectId}/captures\` | Reality captures for a project (\`page\`, \`perPage\`) |
| \`GET /projects/{projectId}/issues\` | Issues for a project (\`page\`, \`perPage\`, \`openOnly\`, \`overdue\`) |
| \`GET /projects/{projectId}/progress\` | Progress report (\`dateFrom\`, \`dateTo\`; default last 30 days) |

Lists answer \`{ "data": [...], "meta": { "page", "perPage", "total", "totalPages" }, "error": null }\`.
Single results answer \`{ "data": {...}, "error": null }\`.

Example:

\`\`\`bash
curl -H "X-API-Key: $M4OS_API_KEY" "${PUBLIC_API_BASE}/projects?perPage=50"
\`\`\`

## MCP endpoint

The same data is available as MCP tools over Streamable HTTP at
\`${MCP_URL}\` (server card: ${MCP_SERVER_CARD_URL}). Send the same
\`X-API-Key\` header. Tools: \`list_projects\`, \`list_captures\`,
\`list_issues\`, \`get_progress_report\`. All are read-only.

## Health

\`GET ${HEALTH_URL}\` answers \`{ "status": "ok" }\` when the API is up.
`;
}

export function buildAgentSkillsIndex(skillDigestHex: string): string {
  if (!/^[0-9a-f]{64}$/.test(skillDigestHex)) throw new Error('skill digest must be 64 lowercase hex characters');
  const doc = {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [
      {
        name: PUBLIC_API_SKILL_NAME,
        type: 'skill-md',
        description:
          'Read M4OS projects, reality captures, issues and progress reports through the read-only Public API or its MCP endpoint.',
        url: `${SITE_URL}${PUBLIC_API_SKILL_PATH}`,
        digest: `sha256:${skillDigestHex}`,
      },
    ],
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// ---- ARD / AI Catalog -----------------------------------------------------

export function buildAiCatalog(): string {
  const doc = {
    specVersion: '0.9',
    host: { displayName: BRAND_NAME, identifier: SITE_URL },
    entries: [
      {
        identifier: 'urn:air:m4os.com:public-api:mcp',
        displayName: `${BRAND_NAME} Public API (MCP)`,
        description: 'Read-only MCP tools for M4OS projects, captures, issues and progress reports. Needs a company API key.',
        type: 'application/mcp-server-card+json',
        url: MCP_SERVER_CARD_URL,
        representativeQueries: [
          'list my construction projects in M4OS',
          'show open issues on an M4OS project',
          'get the progress report for a construction project',
        ],
      },
      {
        identifier: 'urn:air:m4os.com:public-api:openapi',
        displayName: `${BRAND_NAME} Public API (OpenAPI)`,
        description: 'OpenAPI description of the read-only M4OS Public API.',
        type: 'application/vnd.oai.openapi+json',
        url: `${SITE_URL}${OPENAPI_PATH}`,
        representativeQueries: [
          'M4OS API for construction site captures',
          'read construction issues from M4OS over REST',
        ],
      },
      {
        identifier: 'urn:air:m4os.com:public-api:skill',
        displayName: `${BRAND_NAME} Public API skill`,
        description: 'How an agent uses the M4OS Public API and its MCP endpoint.',
        type: 'text/markdown',
        url: `${SITE_URL}${PUBLIC_API_SKILL_PATH}`,
        representativeQueries: [
          'how do I connect an agent to M4OS',
          'M4OS API key and endpoints',
        ],
      },
    ],
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}
