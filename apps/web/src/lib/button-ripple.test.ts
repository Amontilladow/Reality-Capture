import { afterEach, describe, expect, it } from 'vitest';
import { installButtonRipple } from './button-ripple';

describe('button ripple', () => {
  let uninstall = () => {};
  afterEach(() => { uninstall(); document.body.innerHTML = ''; });

  it('adds a ripple to a pressed .btn and none to a disabled one', () => {
    uninstall = installButtonRipple();
    document.body.innerHTML = '<button class="btn-primary"><span>Go</span></button><button class="btn" disabled>No</button>';
    const [on, off] = Array.from(document.querySelectorAll('button'));
    on.querySelector('span')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
    off.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(on.querySelectorAll('.btn-ripple')).toHaveLength(1);
    expect(on.querySelector('.btn-ripple')!.getAttribute('aria-hidden')).toBe('true');
    expect(off.querySelectorAll('.btn-ripple')).toHaveLength(0);
  });
});
