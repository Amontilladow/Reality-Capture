import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ISSUE_STATUSES } from '@engineeringos/types';
import { ForceStatusDto } from './force-status.dto';
import { UpdateIssueDto } from './update-issue.dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  return (await validate(plainToInstance(cls, body))).map((e) => e.property);
}

describe('issue status DTOs follow the shared status list', () => {
  it('ISSUE_STATUSES lists every status once, pending_verification included', () => {
    expect(new Set(ISSUE_STATUSES).size).toBe(ISSUE_STATUSES.length);
    expect(ISSUE_STATUSES).toHaveLength(10);
    expect(ISSUE_STATUSES).toContain('pending_verification');
  });

  it('force status accepts every status, including pending_verification', async () => {
    for (const status of ISSUE_STATUSES) {
      expect(await errorsFor(ForceStatusDto, { status })).toEqual([]);
    }
    expect(await errorsFor(ForceStatusDto, { status: 'done' })).toEqual(['status']);
  });

  it('a plain update accepts any status but closed, which only POST :id/close may set', async () => {
    for (const status of ISSUE_STATUSES.filter((s) => s !== 'closed')) {
      expect(await errorsFor(UpdateIssueDto, { status })).toEqual([]);
    }
    expect(await errorsFor(UpdateIssueDto, { status: 'closed' })).toEqual(['status']);
  });
});
