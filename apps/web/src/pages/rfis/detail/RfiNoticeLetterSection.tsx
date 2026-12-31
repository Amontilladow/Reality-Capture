import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Project } from '@engineeringos/types';
import { RfiNoticeLetterModal } from '../../../components/rfis/RfiNoticeLetterModal';
import { getRfiLetter } from '../../../lib/api/rfi-letters.api';
import { apiDownload, apiErrorMessage } from '../../../lib/api/client';
import type { ProjectMember } from '../../../lib/api/projects.api';
import type { RfiListItem } from '../../../lib/api/rfis.api';

/** The notice letter, inside the RFI itself: write it, reopen it, download it (also after it is shared). */
export function RfiNoticeLetterSection({ projectId, rfi, project, members, canWrite }: {
  projectId: string; rfi: RfiListItem; project?: Project; members: ProjectMember[]; canWrite: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const hasImpact = rfi.costImpactLevel !== 'no' || rfi.timeImpactLevel !== 'no';
  const letter = useQuery({
    queryKey: ['rfi-letter', projectId, rfi.id],
    queryFn: () => getRfiLetter(projectId, rfi.id),
    enabled: hasImpact,
  }).data;
  if (!hasImpact) {
    return (
      <section className="panel tick-frame p-6 space-y-2">
        <div className="field-label !mb-0">Notice letter</div>
        <p className="text-xs text-ink-500">
          For an RFI with cost or time impact. {canWrite ? 'Set Cost impact or Time impact to Yes and press Save; the letter opens here.' : 'This RFI has none recorded.'}
        </p>
      </section>
    );
  }

  return (
    <section className="panel tick-frame p-6 space-y-4">
      <div className="field-label !mb-0">Notice letter</div>
      <p className="text-xs text-ink-500">
        {letter ? (letter.status === 'shared' ? 'Shared.' : 'Draft saved.') : 'Not written yet.'}
        {letter?.additionalRfiIds?.length ? ` Covers ${1 + letter.additionalRfiIds.length} RFIs.` : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        {canWrite && (
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => setOpen(true)}>
            {letter ? 'Open letter' : 'Write letter'}
          </button>
        )}
        {letter && (
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => {
            setError('');
            apiDownload(`/projects/${projectId}/rfis/${rfi.id}/letter/pdf`, `${rfi.rfiNumber ?? rfi.id}-notice-letter.pdf`)
              .catch((err) => setError(apiErrorMessage(err)));
          }}>
            Download PDF
          </button>
        )}
      </div>
      {error && <p className="field-error">{error}</p>}
      <RfiNoticeLetterModal open={open} onClose={() => setOpen(false)} projectId={projectId} rfi={rfi} project={project} members={members} />
    </section>
  );
}
