import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { GetVyraButton } from '../../components/captures/GetVyraButton';
import { PageHeader } from '../../components/layout/PageHeader';
import { FORMA_TAGLINE } from './brand';
import { ProductLockup } from './ProductLockup';
import { FormaDownloadDrawer } from './FormaDownloadDrawer';

function Card({ name, tagline, text, children }: { name: 'FORMA' | 'NEXUS' | 'VYRA'; tagline: string; text: string; children: ReactNode }) {
  const id = `p-${name.toLowerCase()}`;
  return (
    <article className="panel flex flex-col gap-4 p-4" aria-labelledby={id}>
      <ProductLockup name={name} id={id} />
      <p className="text-sm font-semibold">{tagline}</p>
      <p className="text-xs text-ink-500">{text}</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-2">{children}</div>
    </article>
  );
}

/** Every M4OS product in one place. */
export default function ProductsPage() {
  const [downloading, setDownloading] = useState(false);
  return (
    <div>
      <PageHeader title="Products" subtitle="The M4OS engineering products." />
      <div className="grid gap-4 p-4 sm:p-6 md:grid-cols-2 xl:grid-cols-3">
        <Card name="FORMA" tagline={FORMA_TAGLINE} text="Slab, wall, column and access scaffold design with calculations, drawings, quantities and a report. A Windows package is also available.">
          <Link to="/projects/products/forma" className="btn-secondary">Open FORMA</Link>
          <button type="button" className="btn-ghost" onClick={() => setDownloading(true)}>Download</button>
        </Card>
        <Card name="NEXUS" tagline="Planning, BIM, quantities and cost" text="Part of M4OS: open a project, then choose Nexus in the menu.">
          <Link to="/projects" className="btn-secondary">Choose a project</Link>
        </Card>
        <Card name="VYRA" tagline="360° reality capture for Android" text="Take a 360° photo of a room with your phone and send it into a project.">
          <GetVyraButton trigger={(open) => <button type="button" className="btn-secondary" onClick={open}>Get VYRA</button>} />
        </Card>
      </div>
      <FormaDownloadDrawer open={downloading} onClose={() => setDownloading(false)} />
    </div>
  );
}
