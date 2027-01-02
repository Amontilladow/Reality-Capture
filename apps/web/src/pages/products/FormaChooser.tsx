import { Link } from 'react-router-dom';
import { ProjectChooser, words } from '../../components/projects/ProjectChooser';
import { useFormaFavicon, FORMA_TAGLINE } from './brand';
import { chooseProject } from './studio/docHooks';

/** FORMA opens on a project, whose name and parties fill the design and its report. A design can also have none. */
export default function FormaChooser() {
  useFormaFavicon();
  return (
    <ProjectChooser
      tool="FORMA"
      name="FORMA by M4OS"
      subtitle={FORMA_TAGLINE}
      banner="/lockups/forma.webp"
      to={() => '/projects/products/forma/tools'}
      onOpen={(p) => chooseProject(p.id)}
      actions={<Link to="/projects/products/forma/tools" onClick={() => chooseProject('')} className="btn-secondary">Open without a project</Link>}
      figures={(p) => [
        { label: 'Phase', value: p.phase ? words(p.phase) : '—' },
        { label: 'City', value: p.city || '—' },
        { label: 'Client', value: p.clientName || '—' },
        { label: 'Consultant', value: p.consultantName || '—' },
      ]}
    />
  );
}
