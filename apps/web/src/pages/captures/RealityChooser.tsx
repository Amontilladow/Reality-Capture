import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { isOutsideParty } from '@engineeringos/types';
import { ProjectChooser } from '../../components/projects/ProjectChooser';
import { CreateProjectModal } from '../../components/projects/CreateProjectModal';
import { PlusIcon } from '../../components/ui/icons';
import { useAuthStore } from '../../store/auth.store';

/** Reality Capture opens on a project: choose it here, or create one. */
export default function RealityChooser() {
  const [createOpen, setCreateOpen] = useState(false);
  const role = useAuthStore((s) => s.user?.companyRole);
  // The main contractor's own tool.
  if (isOutsideParty(role)) return <Navigate to="/projects" replace />;
  return (
    <ProjectChooser
      tool="Reality Capture"
      name="REALITY by M4OS"
      subtitle="The 3D model against the site as built"
      banner="/lockups/reality.webp"
      // A project without Reality Capture shows Site capture from the same address.
      to={(p) => `/projects/${p.id}/reality`}
      actions={role === 'super_admin' ? (
        <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary"><PlusIcon /> New project</button>
      ) : undefined}
      figures={(p) => [
        { label: 'Captures', value: Number(p.captureCount ?? 0) },
        { label: 'Open issues', value: Number(p.openIssueCount ?? 0), alert: Number(p.openIssueCount) > 0 },
        { label: 'Team', value: Number(p.memberCount ?? 0) },
        { label: 'City', value: p.city || '—' },
      ]}
    >
      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </ProjectChooser>
  );
}
