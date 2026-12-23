import { Modal } from '../ui/Modal';
import { SignupLinkSection } from './SignupLinkSection';
import { ProjectJoinLinkSection } from './ProjectJoinLinkSection';
import { ProjectJoinRequestsSection } from './ProjectJoinRequestsSection';
import { useManageMembers } from './useManageMembers';
import { CurrentMembersSection } from './CurrentMembersSection';
import { AddMembersSection } from './AddMembersSection';
import { InviteMemberSection } from './InviteMemberSection';
import { PendingApprovalsSection } from './PendingApprovalsSection';
import { CompanyMembersSection } from './CompanyMembersSection';
import { ProjectPermissionsSection } from './ProjectPermissionsSection';
import { ProjectOrganizationsSection } from './ProjectOrganizationsSection';

export function ManageMembersModal({
  open,
  onClose,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
}) {
  const mm = useManageMembers(projectId, open);
  const { canManageOrganizations, isSuperAdmin } = mm;

  return (
    <Modal open={open} onClose={onClose} title="Project team" wide>
      <div className="space-y-4">
        <CurrentMembersSection mm={mm} />

        <AddMembersSection mm={mm} />

        {canManageOrganizations && (
          <div className="pt-4 border-t border-base-600">
            <div className="space-y-6">
              <ProjectJoinRequestsSection projectId={projectId} />
              <ProjectJoinLinkSection projectId={projectId} />
            </div>
          </div>
        )}

        {isSuperAdmin && (
          <div className="pt-4 border-t border-base-600">
            <SignupLinkSection />
          </div>
        )}

        <InviteMemberSection mm={mm} />

        <PendingApprovalsSection mm={mm} />

        <CompanyMembersSection mm={mm} />

        <ProjectPermissionsSection mm={mm} />

        <ProjectOrganizationsSection mm={mm} projectId={projectId} />
      </div>
    </Modal>
  );
}
