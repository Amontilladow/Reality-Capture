import { useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { requestToJoinProject } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Alert } from '../../components/ui/Alert';
import { PageHeader } from '../../components/layout/PageHeader';

// Opened from a project's link. It sits behind sign-in: it never creates an account, so a stranger is sent to the
// sign-in page and cannot register from here. A signed-in, approved member of the company only files a request,
// which the project's administrator confirms (and sets the project role).
export default function JoinProjectPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const code = (params.get('code') ?? '').trim();
  const asked = useRef(false);
  const join = useMutation({ mutationFn: () => requestToJoinProject(code) });

  useEffect(() => {
    if (!code || asked.current) return;
    asked.current = true;
    join.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  return (
    <div>
      <PageHeader title="Join a project" />
      <div className="px-4 sm:px-6 py-6 max-w-xl space-y-4">
        {!code && <Alert tone="danger">This link is incomplete. Ask for a new one.</Alert>}
        {code && join.isPending && <p className="text-sm text-ink-500">Sending your request…</p>}
        {join.isError && <Alert tone="danger">{apiErrorMessage(join.error)}</Alert>}
        {join.data?.status === 'pending' && (
          <Alert tone="success">Your request to join “{join.data.projectName}” was sent. The project administrator will confirm it and set your role.</Alert>
        )}
        {join.data?.status === 'member' && (
          <>
            <Alert tone="info">You are already a member of “{join.data.projectName}”.</Alert>
            <button type="button" className="btn-primary" onClick={() => navigate(`/projects/${join.data!.projectId}`)}>Open the project</button>
          </>
        )}
        <Link to="/projects" className="inline-block py-2 text-sm text-blueprint hover:text-blueprint-hover">Back to projects</Link>
      </div>
    </div>
  );
}
