import { useAuthStore } from '../../store/auth.store';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { ProjectSwitcher } from './ProjectContextPanel';
import { useProjectContext } from './useProjectContext';

// The signed-in person: avatar with an online dot, name and role badge,
// then (inside a project) the project switcher, or their email outside one.
export function SidebarProfile({ projectId }: { projectId?: string }) {
  const user = useAuthStore((s) => s.user);
  const initials = (user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '');
  // The person's real company role ("Super Admin", "Project Manager", ...),
  // not a generic "Admin": it decides what they can do across the company.
  const companyRoleLabel = user?.companyRole ? COMPANY_ROLE_LABELS[user.companyRole] : undefined;

  return (
    <div className="flex items-center gap-4 mt-6">
      <div className="relative w-14 h-14 shrink-0 rounded-full grid place-items-center text-lg font-semibold text-on-noir bg-noir ring-2 ring-ink-100/50 shadow-lg">
        {initials}
        <span aria-label="Signed in" role="img" className="absolute right-0 bottom-0 w-3.5 h-3.5 rounded-full bg-ok ring-2 ring-base-950" />
      </div>
      <div className="min-w-0 flex-1">
        {projectId ? (
          <ProjectProfileLines projectId={projectId} name={`${user?.firstName ?? ''} ${user?.lastName ?? ''}`} fallbackRole={companyRoleLabel} />
        ) : (
          <>
            <ProfileName name={`${user?.firstName ?? ''} ${user?.lastName ?? ''}`} role={companyRoleLabel} />
            <div className="text-sm text-ink-500 truncate">{user?.email}</div>
          </>
        )}
      </div>
    </div>
  );
}

// Company role stays the badge (it's who they are across the company); the
// project role is shown as its own line, so neither hides the other.
function ProjectProfileLines({ projectId, name, fallbackRole }: { projectId: string; name: string; fallbackRole?: string }) {
  const { roleLabel, orgSlotLabel } = useProjectContext(projectId);
  return (
    <>
      {/* On a project, the badge is the person's organization on THIS project when one is recorded; their company
          title (which decides what they may do) stays visible as its own line, so neither hides the other. */}
      <ProfileName name={name} role={orgSlotLabel ?? fallbackRole ?? roleLabel} />
      {orgSlotLabel && fallbackRole && <div className="text-xs text-ink-500 truncate">Company title: {fallbackRole}</div>}
      {roleLabel && <div className="text-xs text-ink-500 truncate">{roleLabel} on this project</div>}
      <ProjectSwitcher projectId={projectId} />
    </>
  );
}

function ProfileName({ name, role }: { name: string; role?: string }) {
  return (
    // The badge sits beside the name when both fit, and wraps under it when
    // a long role ("Project lead") would otherwise squeeze the name.
    <div className="flex flex-wrap items-center gap-x-2 min-w-0">
      <span className="max-w-full text-lg font-semibold text-ink-100 truncate">{name}</span>
      {role && (
        <span className="shrink-0 px-2 rounded-md bg-blueprint/15 text-blueprint ring-1 ring-inset ring-blueprint/30 text-eyebrow leading-5 font-semibold uppercase tracking-wider">
          {role}
        </span>
      )}
    </div>
  );
}
