import { ProjectChooser, words } from '../../components/projects/ProjectChooser';
import { useNexusIcons } from './brand';

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** NEXUS opens on a project: choose it here. */
export default function NexusChooser() {
  useNexusIcons();
  return (
    <ProjectChooser
      tool="NEXUS"
      name="NEXUS by M4OS"
      subtitle="Planning, BIM, quantities and cost"
      banner="/lockups/nexus.webp"
      to={(p) => `/projects/${p.id}/nexus`}
      figures={(p) => [
        { label: 'Phase', value: p.phase ? words(p.phase) : '—' },
        { label: 'Team', value: p.memberCount == null ? '—' : Number(p.memberCount) },
        { label: 'Start', value: day(p.startDate) },
        { label: 'Planned finish', value: day(p.expectedEndDate) },
      ]}
    />
  );
}
