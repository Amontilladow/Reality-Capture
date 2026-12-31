import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import AssistantPage from './AssistantPage';
import { askAssistantStream, getAssistantQuota } from '../lib/api/assistant.api';
import * as projectsApi from '../lib/api/projects.api';

vi.mock('../lib/api/assistant.api', () => ({ askAssistantStream: vi.fn(), getAssistantQuota: vi.fn() }));
vi.mock('../lib/api/projects.api', () => ({ getProject: vi.fn(), getAssignableMembers: vi.fn(), getHierarchy: vi.fn() }));
vi.mock('../components/rfis/RfiFormModal', () => ({ RfiFormModal: ({ open, initialValues }: { open: boolean; initialValues: { subject?: string } }) => (open ? <div role="dialog">RFI draft: {initialValues.subject}</div> : null) }));
vi.mock('../components/issues/IssueFormModal', () => ({ IssueFormModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Issue draft</div> : null) }));
vi.mock('../components/snagging/SnagItemFormModal', () => ({ SnagItemFormModal: ({ open, draftValues }: { open: boolean; draftValues: { title?: string } }) => (open ? <div role="dialog">Snag draft: {draftValues.title}</div> : null) }));

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });

function renderPage(route = '/projects/p1/assistant') {
  return renderWithProviders(<AssistantPage />, { route, path: '/projects/:projectId/assistant' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
  vi.mocked(projectsApi.getAssignableMembers).mockResolvedValue([]);
  vi.mocked(projectsApi.getHierarchy).mockResolvedValue([]);
  vi.mocked(getAssistantQuota).mockResolvedValue({ dailyUsed: 3, dailyLimit: 50 } as never);
});

describe('AssistantPage', () => {
  it('shows the quota and the empty prompt with the record context', async () => {
    renderPage('/projects/p1/assistant?resourceType=snag_item&resourceId=s1');
    expect(await screen.findByText('3 / 50 requests today')).toBeInTheDocument();
    expect(screen.getByText('Currently looking at this snag item. Follow-up questions can refer to it directly.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('streams an answer and keeps the conversation', async () => {
    let release!: () => void;
    vi.mocked(askAssistantStream).mockImplementation(async (_p, _q, _h, _c, onDelta) => {
      onDelta('There are ');
      await new Promise<void>((r) => { release = r; });
      return { answer: 'There are 4 open RFIs.', toolsUsed: [], remainingQuota: { dailyUsed: 4, dailyLimit: 50 } };
    });
    const user = userEvent.setup();
    renderPage('/projects/p1/assistant?resourceType=rfi&resourceId=r1');
    await user.type(screen.getByPlaceholderText('Ask a question about this project…'), '  How many RFIs are open?  {Enter}');
    expect(await screen.findByText('There are')).toBeInTheDocument();
    expect(screen.getByText('How many RFIs are open?')).toBeInTheDocument();
    release();
    expect(await screen.findByText('There are 4 open RFIs.')).toBeInTheDocument();
    expect(askAssistantStream).toHaveBeenCalledWith('p1', 'How many RFIs are open?', [], { currentResourceType: 'rfi', currentResourceId: 'r1' }, expect.any(Function), expect.any(AbortSignal));
    expect(screen.getByPlaceholderText('Ask a question about this project…')).toHaveValue('');
  });

  it('drops off-topic exchanges from the history it sends', async () => {
    vi.mocked(askAssistantStream)
      .mockResolvedValueOnce({ answer: 'I can only help with this project.', blocked: true, toolsUsed: [], remainingQuota: { dailyUsed: 1, dailyLimit: 50 } })
      .mockResolvedValueOnce({ answer: 'Two NCRs are open.', toolsUsed: [], remainingQuota: { dailyUsed: 2, dailyLimit: 50 } });
    const user = userEvent.setup();
    renderPage();
    const box = screen.getByPlaceholderText('Ask a question about this project…');
    await user.type(box, 'Write me a poem{Enter}');
    expect(await screen.findByText('I can only help with this project.')).toBeInTheDocument();
    await user.type(box, 'Open NCRs?{Enter}');
    expect(await screen.findByText('Two NCRs are open.')).toBeInTheDocument();
    expect(vi.mocked(askAssistantStream).mock.calls[1][2]).toEqual([]);
    expect(vi.mocked(askAssistantStream).mock.calls[1][3]).toBeUndefined();
  });

  it('says under the answer when M4OS AI stood in for the own provider', async () => {
    vi.mocked(askAssistantStream).mockResolvedValue({ answer: 'Two RFIs are open.', notice: 'Your own AI provider has no credit left.', toolsUsed: [], remainingQuota: { dailyUsed: 1, dailyLimit: 50 } });
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByPlaceholderText('Ask a question about this project…'), 'Open RFIs?{Enter}');
    expect(await screen.findByText('Two RFIs are open.')).toBeInTheDocument();
    expect(screen.getByText('Your own AI provider has no credit left.')).toBeInTheDocument();
  });

  it('opens a drafted RFI or snag for review', async () => {
    vi.mocked(askAssistantStream)
      .mockResolvedValueOnce({ answer: 'Here is a draft.', draft: { type: 'rfi', fields: { subject: 'Waterproofing detail' } }, toolsUsed: [], remainingQuota: { dailyUsed: 1, dailyLimit: 50 } } as never)
      .mockResolvedValueOnce({ answer: 'Snag drafted.', draft: { type: 'snag', fields: { title: 'Chipped tile' } }, toolsUsed: [], remainingQuota: { dailyUsed: 2, dailyLimit: 50 } } as never);
    const user = userEvent.setup();
    renderPage();
    const box = screen.getByPlaceholderText('Ask a question about this project…');
    await user.type(box, 'Draft an RFI{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Review draft RFI' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('RFI draft: Waterproofing detail');
    await user.type(box, 'Draft a snag{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Review draft snag item' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Snag draft: Chipped tile');
  });

  it('keeps an unanswered question on screen with the error and starts over on New chat', async () => {
    vi.mocked(askAssistantStream).mockRejectedValue(new Error('Daily limit reached'));
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByPlaceholderText('Ask a question about this project…'), 'Status?{Enter}');
    expect(await screen.findByText('Daily limit reached')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-failed-question')).toHaveTextContent('Status?Not answered');
    expect(screen.getByPlaceholderText('Ask a question about this project…')).toHaveValue('Status?');
    await waitFor(() => expect(getAssistantQuota).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Daily limit reached')).not.toBeInTheDocument();
    expect(screen.queryByTestId('assistant-failed-question')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Ask a question about this project…')).toHaveValue('');
  });
});
