import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import AiSettingsPage from './AiSettingsPage';
import * as ai from '../../lib/api/ai-connections.api';

vi.mock('../../lib/api/ai-connections.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/ai-connections.api')>()),
  getAiConnectionStatus: vi.fn(), connectAiProvider: vi.fn(), testAiConnection: vi.fn(), disconnectAiProvider: vi.fn(),
}));

async function pickProvider(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: 'Provider' }));
  await user.click(await screen.findByRole('option', { name }));
}

const fresh = new Date().toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ai.getAiConnectionStatus).mockResolvedValue({ connected: false } as never);
  vi.mocked(ai.connectAiProvider).mockResolvedValue({} as never);
  vi.mocked(ai.disconnectAiProvider).mockResolvedValue({} as never);
});

describe('AiSettingsPage', () => {
  it('defaults to the platform AI and connects OpenAI with a trimmed key', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AiSettingsPage />);
    expect(await screen.findByText('RealityCapture AI')).toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-4o');
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText('API key'), ' sk-test ');
    await user.click(connect);
    await waitFor(() => expect(ai.connectAiProvider).toHaveBeenCalledWith({ provider: 'openai', model: 'gpt-4o', baseUrl: undefined, apiKey: 'sk-test' }));
    await waitFor(() => expect(screen.getByLabelText('API key')).toHaveValue(''));
  });

  it('asks Ollama for a base URL and no API key', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AiSettingsPage />);
    await screen.findByText('RealityCapture AI');
    await pickProvider(user, 'Ollama (self-hosted)');
    expect(screen.getByLabelText('Model')).toHaveValue('llama3');
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument();
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText('Base URL'), 'http://gpu-box:11434/v1');
    await user.click(connect);
    await waitFor(() => expect(ai.connectAiProvider).toHaveBeenCalledWith({ provider: 'ollama', model: 'llama3', baseUrl: 'http://gpu-box:11434/v1', apiKey: undefined }));
  });

  it('shows connection errors from the API', async () => {
    vi.mocked(ai.connectAiProvider).mockRejectedValue(new Error('Invalid API key'));
    const user = userEvent.setup();
    renderWithProviders(<AiSettingsPage />);
    await screen.findByText('RealityCapture AI');
    await pickProvider(user, 'Anthropic');
    expect(screen.getByLabelText('Model')).toHaveValue('claude-sonnet-4-6');
    await user.type(screen.getByLabelText('API key'), 'bad');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Invalid API key')).toBeInTheDocument();
  });

  it('shows a fresh connection and lets the user test and disconnect it', async () => {
    vi.mocked(ai.getAiConnectionStatus).mockResolvedValue({ connected: true, provider: 'gemini', model: 'gemini-2.0-flash', apiKeyLast4: 'wxyz', lastValidatedAt: fresh } as never);
    vi.mocked(ai.testAiConnection).mockResolvedValue({ ok: true } as never);
    const user = userEvent.setup();
    renderWithProviders(<AiSettingsPage />);
    expect(await screen.findByText('My AI Provider')).toBeInTheDocument();
    expect(screen.getByText('Google Gemini · gemini-2.0-flash')).toBeInTheDocument();
    expect(screen.getByText('Connected ✓')).toBeInTheDocument();
    expect(screen.getByText('…wxyz')).toBeInTheDocument();
    expect(ai.testAiConnection).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Replace Connection' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByText('Connection OK.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(ai.disconnectAiProvider).toHaveBeenCalled());
  });

  it('re-tests a stale connection automatically and reports a failure', async () => {
    vi.mocked(ai.getAiConnectionStatus).mockResolvedValue({ connected: true, provider: 'openai', model: 'gpt-4o', lastValidatedAt: '2026-01-01T00:00:00Z' } as never);
    vi.mocked(ai.testAiConnection).mockResolvedValue({ ok: false, error: 'Quota exceeded' } as never);
    renderWithProviders(<AiSettingsPage />);
    expect(await screen.findByText('Quota exceeded')).toBeInTheDocument();
    expect(ai.testAiConnection).toHaveBeenCalledTimes(1);
  });
});
