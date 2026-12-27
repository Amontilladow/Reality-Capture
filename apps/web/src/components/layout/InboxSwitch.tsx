import { NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getMailStatus } from '../../lib/api/mail.api';
import { mailKeys } from '../../lib/query-keys';

// One inbox for team messages and email (user test 19 Dec 2026): the sidebar
// has a single Inbox row, and this switch at the top of either page moves
// between the two. Email shows only while the Mail Centre is on for the
// workspace; otherwise there is nothing to switch to.
export const INBOX_VIEWS = [
  { to: '/projects/messages', label: 'Team messages' },
  { to: '/mail', label: 'Email' },
] as const;

export function InboxSwitch() {
  const mailStatus = useQuery({ queryKey: mailKeys.status(), queryFn: getMailStatus, staleTime: 5 * 60_000, retry: false });
  if (!mailStatus.data?.enabled) return null;
  return (
    <nav aria-label="Inbox" className="inline-flex rounded-full border border-ink-100/10">
      {INBOX_VIEWS.map((v) => (
        <NavLink
          key={v.to}
          to={v.to}
          className={({ isActive }) =>
            `rounded-full px-4 py-2 text-xs font-medium transition-colors ${isActive ? 'bg-ink-100/10 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}
        >
          {v.label}
        </NavLink>
      ))}
    </nav>
  );
}
