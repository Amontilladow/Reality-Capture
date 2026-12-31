import { readFileSync } from 'fs';
import { join } from 'path';
import { BRIEFING_PROMPTS } from './briefing-prompts';

// Python joins adjacent string literals; do the same so a prompt split over lines can be compared.
const source = (file: string) => readFileSync(join(__dirname, '../../../../../ai-service/app/routers', file), 'utf8')
  .replace(/"\s*\n\s*"/g, '');

describe('briefing prompts match the ai-service copies', () => {
  it.each([['risk', 'risk.py'], ['riskExplanation', 'risk.py'], ['reports', 'reports.py']] as const)('%s', (kind, file) => {
    const { system, instruction, maxTokens } = BRIEFING_PROMPTS[kind];
    const python = source(file);
    expect(python).toContain(`SYSTEM = """${system}"""`);
    const call = python.slice(python.indexOf(instruction));
    expect(python).toContain(instruction);
    expect(/max_tokens=(\d+)/.exec(call)?.[1]).toBe(String(maxTokens));
  });
});
