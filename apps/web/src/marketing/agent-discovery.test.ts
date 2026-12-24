import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGENT_DISCOVERY_PATHS,
  CONTENT_SIGNAL,
  MCP_SERVER_CARD_URL,
  OPENAPI_OPERATIONS,
  PUBLIC_API_SKILL_NAME,
  buildAgentSkillsIndex,
  buildAiCatalog,
  buildApiCatalog,
  buildHomeLinkHeader,
  buildOpenApi,
  buildPublicApiSkillMd,
} from './agent-discovery';
import { buildRobotsTxt, PRIVATE_PREFIXES, TRAINING_CRAWLERS } from './seo';
import { MARKETING_PAGES } from './page-registry';

const render = readFileSync(path.resolve(__dirname, '../../../../render.yaml'), 'utf8');
const web = render.slice(render.search(/name: engineeringos-web\n/));
const header = (p: string, name: string) =>
  [...web.matchAll(/- path: (\S+)\n\s+name: (\S+)\n\s+value: ([^\n]+)\n/g)]
    .filter((m) => m[1] === p && m[2] === name)
    .map((m) => m[3].replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1'));

describe('agent discovery documents', () => {
  it('home page Link header in render.yaml matches the builder (RFC 8288)', () => {
    expect(header('/', 'Link')).toEqual([buildHomeLinkHeader()]);
    for (const rel of ['api-catalog', 'ai-catalog', 'service-doc', 'service-desc']) {
      expect(buildHomeLinkHeader()).toContain(`rel="${rel}"`);
    }
  });

  it('serves each document with the media type its spec requires', () => {
    expect(header('/.well-known/api-catalog', 'Content-Type')[0]).toMatch(/^application\/linkset\+json/);
    expect(header('/.well-known/ai-catalog.json', 'Content-Type')).toEqual(['application/ai-catalog+json']);
    expect(header('/.well-known/*', 'Access-Control-Allow-Origin')).toEqual(['*']);
    expect(header('/*', 'Content-Signal')).toEqual([CONTENT_SIGNAL]);
  });

  it('API catalog is a linkset with service-desc, service-doc and status per API (RFC 9727)', () => {
    const doc = JSON.parse(buildApiCatalog());
    expect(doc.linkset.length).toBeGreaterThan(0);
    for (const entry of doc.linkset) {
      expect(entry.anchor).toMatch(/^https:\/\//);
      expect(entry['service-desc'][0].href).toMatch(/^https:\/\//);
      expect(entry['service-doc'][0].href).toMatch(/^https:\/\//);
      expect(entry.status[0].href).toMatch(/\/health$/);
    }
  });

  it('AI catalog entries have conformant identifiers, one url and 2-5 queries', () => {
    const doc = JSON.parse(buildAiCatalog());
    expect(doc.entries.length).toBeGreaterThan(0);
    for (const e of doc.entries) {
      expect(e.identifier).toMatch(/^urn:air:m4os\.com(:[a-z0-9/-]+){1,2}$/);
      expect(typeof e.type).toBe('string');
      expect(e.url).toMatch(/^https:\/\//);
      expect(e.data).toBeUndefined();
      expect(e.representativeQueries.length).toBeGreaterThanOrEqual(2);
      expect(e.representativeQueries.length).toBeLessThanOrEqual(5);
    }
    expect(doc.entries.some((e: { url: string }) => e.url === MCP_SERVER_CARD_URL)).toBe(true);
  });

  it('agent skills index carries the SHA-256 of the skill it lists', () => {
    const skill = buildPublicApiSkillMd();
    const hex = createHash('sha256').update(skill, 'utf8').digest('hex');
    const doc = JSON.parse(buildAgentSkillsIndex(hex));
    expect(doc.$schema).toBe('https://schemas.agentskills.io/discovery/0.2.0/schema.json');
    expect(doc.skills).toHaveLength(1);
    expect(doc.skills[0]).toMatchObject({ name: PUBLIC_API_SKILL_NAME, type: 'skill-md', digest: `sha256:${hex}` });
    expect(PUBLIC_API_SKILL_NAME).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(skill.startsWith(`---\nname: ${PUBLIC_API_SKILL_NAME}\ndescription: `)).toBe(true);
    expect(() => buildAgentSkillsIndex('nothex')).toThrow();
  });

  it('OpenAPI lists exactly the routes of the Public API controller', () => {
    const controller = path.resolve(__dirname, '../../../api/src/modules/public-api/public-api.controller.ts');
    if (!existsSync(controller)) return;
    const src = readFileSync(controller, 'utf8');
    const routes = [...src.matchAll(/@Get\('([^']*)'\)/g)].map((m) => `GET /${m[1].replace(/:(\w+)/g, '{$1}')}`);
    expect(routes.sort()).toEqual([...OPENAPI_OPERATIONS].sort());
    const doc = JSON.parse(buildOpenApi());
    const documented = Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${p}`));
    expect(documented.sort()).toEqual([...OPENAPI_OPERATIONS].sort());
    expect(doc.components.securitySchemes.apiKey).toEqual({ type: 'apiKey', in: 'header', name: 'X-API-Key' });
  });

  it('describes nothing private: no tenant data, no private app route', () => {
    const all = [buildApiCatalog(), buildAiCatalog(), buildOpenApi(), buildPublicApiSkillMd()].join('\n');
    for (const prefix of PRIVATE_PREFIXES) expect(all).not.toContain(`m4os.com${prefix}`);
    expect(all).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});

describe('robots.txt agent signals', () => {
  const txt = buildRobotsTxt(MARKETING_PAGES.filter((p) => !p.draft));

  it('declares Content Signals that match the written policy (no training)', () => {
    expect(CONTENT_SIGNAL).toBe('ai-train=no, search=yes, ai-input=yes');
    expect(txt).toContain(`Content-Signal: ${CONTENT_SIGNAL}`);
  });

  it('lets non-training agents fetch the discovery documents, but not training crawlers', () => {
    const groups = txt.split('\n\n');
    for (const p of AGENT_DISCOVERY_PATHS) {
      expect(txt).toContain(`Allow: ${p}`);
      for (const g of groups.filter((x) => TRAINING_CRAWLERS.some((b) => x.includes(`User-agent: ${b}\n`)))) {
        expect(g).not.toContain(`Allow: ${p}`);
      }
    }
  });
});
