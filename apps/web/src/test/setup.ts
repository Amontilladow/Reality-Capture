import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Screens ask the server which actions to offer. Component tests get "all of them" unless they say otherwise.
vi.mock('../lib/api/project-access.api', async () => {
  const { PROJECT_CAPABILITIES } = await import('@engineeringos/types');
  return { getProjectAccess: vi.fn(async () => Object.fromEntries(PROJECT_CAPABILITIES.map((c) => [c, true]))) };
});
