import { useAuthStore } from '../../store/auth.store';
import { usePreferences } from './hooks';
import { greetingFor, useNow, zonedParts } from './time';

// One line above the summary: a greeting and a live clock, both in the
// person's saved time zone (else the device's), so the greeting turns from
// morning to afternoon by itself. The settings for both are on Calendar.
export function Greeting() {
  const firstName = useAuthStore((s) => s.user?.firstName)?.trim();
  const { timeZone, hour12 } = usePreferences();
  const now = useNow();
  const t = zonedParts(now, timeZone, hour12);
  const date = now.toLocaleDateString(undefined, { timeZone, weekday: 'long', day: 'numeric', month: 'long' });
  return (
    // Phone: the greeting, then the date and the time on one line. Wider: the time sits beside both.
    <section aria-label="Greeting and time" className="grid grid-cols-[1fr_auto] items-end gap-x-4 px-2">
      <p className="col-span-2 sm:col-span-1 font-display text-lg sm:text-2xl font-bold tracking-tight text-ink-100 break-words">
        {greetingFor(t.hour)}{firstName ? <>, <bdi>{firstName}</bdi></> : ''}
      </p>
      <p className="sm:row-start-2 text-sm text-ink-300">{date}</p>
      <time dateTime={now.toISOString()} className="sm:col-start-2 sm:row-start-1 sm:row-span-2 whitespace-nowrap font-display text-lg sm:text-4xl font-bold tabular-nums tracking-tight text-ink-100">
        {t.time}<span aria-hidden="true" className="ml-2 inline-block w-6 text-sm font-medium tracking-normal text-ink-500">{t.seconds}</span>
      </time>
    </section>
  );
}
