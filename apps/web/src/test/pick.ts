import { screen } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

/** Chooses from the M4OS dropdown (components/ui/Listbox): open it, then click the option with this text. */
export async function pick(user: Pick<ReturnType<typeof userEvent.setup>, 'click'>, trigger: HTMLElement, option: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: option }));
}
