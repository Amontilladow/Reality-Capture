import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { invalidateIssue, invalidateProjectIssues, issueKeys } from './issue-queries';

function invalidatedKeys(run: (client: QueryClient) => void) {
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');
  run(client);
  return spy.mock.calls.map(([filters]) => filters?.queryKey);
}

describe('issue query invalidation', () => {
  it('refreshes lists, counts and the dashboard for any issue change', () => {
    expect(invalidatedKeys((c) => invalidateProjectIssues(c, 'p1'))).toEqual([
      issueKeys.lists('p1'),
      issueKeys.summary('p1'),
      issueKeys.dashboard('p1'),
    ]);
  });

  it('adds the issue detail, history and evidence for a single-issue change', () => {
    const keys = invalidatedKeys((c) => invalidateIssue(c, 'p1', 'i1'));
    expect(keys).toEqual(expect.arrayContaining([
      issueKeys.dashboard('p1'),
      issueKeys.detail('p1', 'i1'),
      issueKeys.activities('p1', 'i1'),
      issueKeys.evidence('p1', 'i1'),
    ]));
  });
});
