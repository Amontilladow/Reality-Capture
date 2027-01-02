import { isOutsideParty } from '@engineeringos/types';
import { useAuthStore } from '../../store/auth.store';
import { useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project } from '@engineeringos/types';
import { uploadProjectCover, removeProjectCover } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { projectKeys } from '../../lib/query-keys';

// The Projects page's way in (Moe, 24 Dec 2026: people did not see that a project's name opens it, and "go against
// the stream"). Each project is a door made of its own photo: the photo drifts slowly behind a navy wash like the
// landing page hero, a gold seam of light runs down the middle, and a pulsing "Tap to enter" sits on it. Hover sets
// the door ajar; a tap swings both leaves open and the project opens behind them. The whole card is one link, so a
// new tab, a long press or a screen reader all still work. Styles: .project-door in index.css.

const FALLBACK_PHOTO = '/branding/reality-capture-hero-dark.webp';
const OPEN_MS = 560;

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function cssUrl(url: string): string {
  return `url("${url.replace(/"/g, '%22')}")`;
}

/** section: a page of the project to open instead of its overview, e.g. 'reality' from the Reality Capture icon. */
export function ProjectDoorCard({ project, canSetPhoto = false, section }: { project: Project; canSetPhoto?: boolean; section?: string }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const href = section ? `/projects/${project.id}/${section}` : `/projects/${project.id}`;
  const photo = cssUrl(project.coverImageUrl || FALLBACK_PHOTO);
  const openIssues = Number(project.openIssueCount ?? 0);
  const members = Number(project.memberCount ?? 0);
  // The totals are not sent to outside parties.
  const outside = useAuthStore((s) => isOutsideParty(s.user?.companyRole));
  const place = [project.city, project.country].filter(Boolean).join(', ');

  function enter(e: MouseEvent<HTMLAnchorElement>) {
    // A new tab or window keeps the browser's own behaviour.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (reducedMotion()) return; // the link opens the project at once
    e.preventDefault();
    if (open) return;
    setOpen(true);
    window.setTimeout(() => navigate(href), OPEN_MS);
  }

  return (
    <div className="relative">
      <Link
        to={href}
        onClick={enter}
        data-open={open ? 'true' : 'false'}
        aria-label={`Enter project ${project.name}`}
        className="project-door force-dark group"
        data-testid="project-door"
      >
        <span className="door-inside" aria-hidden="true">
          <span className="text-sm font-semibold text-ink-100">Opening {project.name}…</span>
        </span>
        <span className="door-leaf door-leaf--left" aria-hidden="true"><span className="door-photo" style={{ backgroundImage: photo }} /></span>
        <span className="door-leaf door-leaf--right" aria-hidden="true"><span className="door-photo" style={{ backgroundImage: photo }} /></span>
        <span className="door-face p-4 md:p-6">
          {project.code && <span className="text-eyebrow uppercase tracking-[0.14em] text-gold font-semibold">{project.code}</span>}
          <span className="block text-xl md:text-2xl font-extrabold leading-tight text-ink-100 break-words">{project.name}</span>
          <span className="mt-2 flex items-end justify-between gap-4">
            <span className="min-w-0 text-xs text-ink-300 truncate">
              {[place, ...(outside ? [] : [`${openIssues} open issue${openIssues === 1 ? '' : 's'}`, `${members} member${members === 1 ? '' : 's'}`])].filter(Boolean).join(' · ')}
            </span>
            <span className="door-enter shrink-0 px-4 py-2 text-xs">
              <span className="md:hidden">Tap to enter</span>
              <span className="hidden md:inline">Enter project</span>
              <svg viewBox="0 0 24 24" className="door-enter-arrow w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </span>
          </span>
        </span>
      </Link>
      {canSetPhoto && <CoverPhotoControl project={project} />}
    </div>
  );
}

// Super admin only: the API refuses everyone else, so this is shown to nobody else.
function CoverPhotoControl({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const done = () => queryClient.invalidateQueries({ queryKey: projectKeys.list() });
  const upload = useMutation({ mutationFn: (file: File) => uploadProjectCover(project.id, file), onSuccess: done });
  const remove = useMutation({ mutationFn: () => removeProjectCover(project.id), onSuccess: done });
  const busy = upload.isPending || remove.isPending;
  const error = upload.error ?? remove.error;
  return (
    <div className="absolute top-2 right-2 z-10 flex flex-col items-end gap-2">
      <div className="flex items-center gap-2">
        {project.coverImageUrl && (
          <button
            type="button" onClick={() => remove.mutate()} disabled={busy}
            className="rounded-full bg-base-950/70 text-ink-100 text-xs px-2 py-2 backdrop-blur-sm hover:bg-base-950/90 force-dark"
            aria-label={`Remove the photo of ${project.name}`}
          >
            Remove
          </button>
        )}
        <button
          type="button" onClick={() => input.current?.click()} disabled={busy}
          className="rounded-full bg-base-950/70 text-ink-100 text-xs px-4 py-2 backdrop-blur-sm hover:bg-base-950/90 force-dark"
          aria-label={`${project.coverImageUrl ? 'Change' : 'Set'} the photo of ${project.name}`}
          data-testid="project-cover-button"
        >
          {busy ? 'Saving…' : project.coverImageUrl ? 'Change photo' : 'Set photo'}
        </button>
      </div>
      <input
        ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f); }}
      />
      {error && <p role="alert" className="max-w-56 rounded-lg bg-base-950/90 px-2 py-2 text-xs text-danger force-dark">{apiErrorMessage(error)}</p>}
    </div>
  );
}
