import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store';
import ScriptReaderPage from './ScriptReaderPage';
import { scriptsKey } from '../lib/prompter/script';

vi.mock('../components/prompter/PrompterView', () => ({
  PrompterView: ({ lines, onClose }: { lines: Array<{ text: string }>; onClose: () => void }) => (
    <div data-testid="prompter">
      {lines.length} lines
      <button onClick={onClose}>Close prompter</button>
    </div>
  ),
}));

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });

function renderPage() {
  return render(<MemoryRouter><ScriptReaderPage /></MemoryRouter>);
}

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1' } as never });
});
afterEach(() => vi.unstubAllGlobals());

describe('ScriptReaderPage', () => {
  it('starts with the sample script, a word count and no saved scripts', () => {
    renderPage();
    expect(screen.getByLabelText('Title')).toHaveValue('New script');
    expect((screen.getByLabelText('Script') as HTMLTextAreaElement).value).toMatch(/^# Site walkthrough/);
    expect(screen.getByText(/\d+ words, about/)).toBeInTheDocument();
    expect(screen.getByText('No saved scripts yet. Write one and press Save.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByText(/Floating over other windows needs desktop Chrome or Edge/)).toBeInTheDocument();
  });

  it('saves, reopens and deletes a script in this browser', async () => {
    const user = userEvent.setup();
    renderPage();
    const title = screen.getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Pour briefing');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved in this browser.');
    const stored = JSON.parse(localStorage.getItem(scriptsKey('u1'))!);
    expect(stored[0]).toMatchObject({ title: 'Pour briefing' });

    await user.click(screen.getByRole('button', { name: 'New' }));
    expect(screen.getByLabelText('Script')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Pour briefing' }));
    expect((screen.getByLabelText('Script') as HTMLTextAreaElement).value).toMatch(/^# Site walkthrough/);

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('status')).toHaveTextContent('Script deleted from this browser.');
    expect(JSON.parse(localStorage.getItem(scriptsKey('u1'))!)).toEqual([]);
  });

  it('opens the prompter on the page and refuses an empty script', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Start prompter' }));
    expect(screen.getByTestId('prompter')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close prompter' }));
    expect(screen.queryByTestId('prompter')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Script'));
    await user.click(screen.getByRole('button', { name: 'Start prompter' }));
    expect(screen.getByRole('status')).toHaveTextContent('Add some script text first.');
  });

  it('floats the prompter in a picture-in-picture window where supported', async () => {
    const pipDoc = document.implementation.createHTMLDocument('pip');
    const pipWin = { document: pipDoc, addEventListener: vi.fn(), close: vi.fn() };
    const requestWindow = vi.fn().mockResolvedValue(pipWin);
    vi.stubGlobal('documentPictureInPicture', { requestWindow });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Float near camera' }));
    expect(requestWindow).toHaveBeenCalledWith({ width: 460, height: 260 });
    expect(await screen.findByText('The prompter is in its own window. Close that window to bring it back here.')).toBeInTheDocument();
    expect(pipDoc.body.querySelector('[data-testid="prompter"]')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('The prompter is floating.');
  });

  it('falls back to the page when the floating window cannot open', async () => {
    vi.stubGlobal('documentPictureInPicture', { requestWindow: vi.fn().mockRejectedValue(new Error('denied')) });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Float near camera' }));
    expect(await screen.findByText('The floating window could not open. Use the prompter on this page instead.')).toBeInTheDocument();
  });
});
