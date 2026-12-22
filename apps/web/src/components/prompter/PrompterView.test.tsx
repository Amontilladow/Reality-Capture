import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrompterView } from './PrompterView';
import type { PromptLine, PrompterSettings } from '../../lib/prompter/script';

const settings: PrompterSettings = { speed: 3, size: 26, mirror: false };

function renderIt(over: Partial<Parameters<typeof PrompterView>[0]> = {}) {
  const props = {
    lines: [] as PromptLine[], playing: false, settings, positionRef: { current: 0 }, height: 300,
    onPlayingChange: vi.fn(), onSettingsChange: vi.fn(), onRestart: vi.fn(), ...over,
  };
  render(<PrompterView {...props} />);
  return props;
}

describe('PrompterView', () => {
  it('asks for a script when there are no lines', () => {
    renderIt();
    expect(screen.getByText('Add a script to start.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close prompter' })).not.toBeInTheDocument();
  });

  it('renders spoken lines, headings and cues', () => {
    renderIt({ lines: [
      { kind: 'heading', text: 'Intro' }, { kind: 'text', text: 'Welcome to the site.' }, { kind: 'gap', text: '' }, { kind: 'cue', text: 'Show slide 2' },
    ] as PromptLine[] });
    expect(screen.getByText('Intro')).toBeInTheDocument();
    expect(screen.getByText('Welcome to the site.')).toBeInTheDocument();
    expect(screen.getByText('Show slide 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Speed')).toHaveTextContent('3');
    expect(screen.getByText(/left$/)).toHaveTextContent('0:00 left');
  });

  it('play, restart and close buttons call back', async () => {
    const onClose = vi.fn();
    const p = renderIt({ onClose });
    await userEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(p.onPlayingChange).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole('button', { name: 'Back to start' }));
    expect(p.onRestart).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Close prompter' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows Pause while playing', () => {
    renderIt({ playing: true });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it('speed and size buttons change settings within their ranges', async () => {
    const p = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Faster' }));
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ ...settings, speed: 4 });
    await userEvent.click(screen.getByRole('button', { name: 'Bigger text' }));
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ ...settings, size: 28 });
    await userEvent.click(screen.getByRole('button', { name: 'Mirror' }));
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ ...settings, mirror: true });
  });

  it('clamps at the ends of the ranges', async () => {
    const p = renderIt({ settings: { speed: 1, size: 56, mirror: true } });
    await userEvent.click(screen.getByRole('button', { name: 'Slower' }));
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ speed: 1, size: 56, mirror: true });
    await userEvent.click(screen.getByRole('button', { name: 'Bigger text' }));
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ speed: 1, size: 56, mirror: true });
    expect(screen.getByRole('button', { name: 'Mirror' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keyboard: space toggles play, arrows change speed', () => {
    const p = renderIt({ settings: { speed: 10, size: 26, mirror: false } });
    const region = screen.getByRole('region', { name: 'Prompter' });
    fireEvent.keyDown(region, { key: ' ' });
    expect(p.onPlayingChange).toHaveBeenCalledWith(true);
    fireEvent.keyDown(region, { key: 'ArrowUp' });
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ speed: 10, size: 26, mirror: false });
    fireEvent.keyDown(region, { key: 'ArrowDown' });
    expect(p.onSettingsChange).toHaveBeenLastCalledWith({ speed: 9, size: 26, mirror: false });
  });
});
