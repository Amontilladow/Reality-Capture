import axios from 'axios';

// Pure (no React Native imports): how a failed record load is explained to the person.
export type RecordFailure = 'not_found' | 'no_access' | 'offline' | 'error';

// 404: deleted or never existed. 401/403: the person's access does not cover it. Anything else is a plain failure.
export function classifyRecordError(err: unknown): RecordFailure {
  if (axios.isAxiosError(err)) {
    if (!err.response) return 'offline';
    if (err.response.status === 404) return 'not_found';
    if (err.response.status === 403 || err.response.status === 401) return 'no_access';
  }
  return 'error';
}

export const RECORD_FAILURE_TEXT: Record<RecordFailure, { title: string; body: string }> = {
  not_found: { title: 'This issue no longer exists', body: 'It may have been deleted or moved. Check the project for the latest issues.' },
  no_access: { title: "You don't have access to this issue", body: 'Ask a project lead to add you to the project if you need it.' },
  offline: { title: 'No connection', body: 'Connect to the internet and try again.' },
  error: { title: 'Something went wrong', body: 'The issue could not be loaded. Try again in a moment.' },
};
