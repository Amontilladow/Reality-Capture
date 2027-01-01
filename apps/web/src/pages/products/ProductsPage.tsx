import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GetVyraButton } from '../../components/captures/GetVyraButton';
import { FORMA_TAGLINE } from './brand';
import { ProductLockup } from './ProductLockup';
import { FormaDownloadDrawer } from './FormaDownloadDrawer';

/** Every M4OS product in one place. */
export default function ProductsPage() {
  const [downloading, setDownloading] = useState(false);
  return (
    <div className="fm fm-page">
      <h1 className="text-2xl font-bold">Products</h1>
      <p className="fm-muted text-sm mb-6">The M4OS engineering products.</p>
      <div className="fm-grid">
        <article className="fm-card" aria-labelledby="p-forma">
          <ProductLockup name="FORMA" id="p-forma" />
          <p className="text-sm fm-muted">{FORMA_TAGLINE}</p>
          <p className="text-sm">Slab formwork design from a structural drawing: calculations, drawings, quantities and a quality report. For Windows.</p>
          <div className="fm-card-actions">
            <button type="button" className="fm-btn fm-btn-primary" onClick={() => setDownloading(true)}>Download</button>
            <Link to="/projects/products/forma" className="fm-btn">Details</Link>
          </div>
        </article>

        <article className="fm-card" aria-labelledby="p-nexus">
          <ProductLockup name="NEXUS" id="p-nexus" />
          <p className="text-sm fm-muted">Planning, BIM, quantities and cost</p>
          <p className="text-sm">Part of M4OS: open a project, then choose Nexus in the menu.</p>
          <div className="fm-card-actions"><Link to="/projects" className="fm-btn">Choose a project</Link></div>
        </article>

        <article className="fm-card" aria-labelledby="p-vyra">
          <ProductLockup name="VYRA" id="p-vyra" />
          <p className="text-sm fm-muted">360° reality capture for Android</p>
          <p className="text-sm">Take a 360° photo of a room with your phone and send it into a project.</p>
          <div className="fm-card-actions">
            <GetVyraButton trigger={(open) => <button type="button" className="fm-btn" onClick={open}>Get VYRA</button>} />
          </div>
        </article>
      </div>
      <FormaDownloadDrawer open={downloading} onClose={() => setDownloading(false)} />
    </div>
  );
}
