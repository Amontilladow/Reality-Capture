import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getMembers } from '../../lib/api/projects.api';
import { useAuthStore } from '../../store/auth.store';
import { projectKeys } from '../../lib/query-keys';

// "RFIs" opens a register straight away (user test 19 Dec 2026: the hub
// page with two cards was an extra click). The two registers are tabs at
// the top of RfisPage. A subcontractor lands on their own register; anyone
// else on the main contractor's. The query string (?new=1 from the
// Overview's quick actions) is kept.
export default function RfisLandingPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { search } = useLocation();
  const currentUser = useAuthStore((s) => s.user);

  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });

  useEffect(() => {
    if (!projectId || membersQuery.isLoading) return;
    const isSubcontractor = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id)?.role === 'subcontractor';
    navigate(`/projects/${projectId}/rfis/${isSubcontractor ? 'subcontractor' : 'main'}${search}`, { replace: true });
  }, [projectId, membersQuery.isLoading, membersQuery.data, currentUser?.id, navigate, search]);

  return <div className="p-4 sm:p-6 text-sm text-ink-500">Opening RFIs…</div>;
}
