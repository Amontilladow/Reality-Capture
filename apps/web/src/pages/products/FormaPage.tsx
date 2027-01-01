import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FORMA_ART, FORMA_TAGLINE, useFormaFavicon } from './brand';
import { FormaDownloadDrawer } from './FormaDownloadDrawer';

const DOES = [
  ['Reads the drawing', 'A DWG or DXF structural drawing, with a screen to check and correct what it found.'],
  ['Designs the formwork', 'Plywood, joists, main beams, props and beam sides, with each check shown.'],
  ['Issues the documents', 'Drawings, calculation report, bill of quantities and cutting lists.'],
  ['Says what is not proven', 'Every result is PASS, REVIEW or FAIL; anything unverified stays REVIEW.'],
];

export default function FormaPage() {
  useFormaFavicon();
  const [downloading, setDownloading] = useState(false);
  return (
    <div className="fm fm-page">
      <Link to="/projects/products" className="fm-btn mb-4">All products</Link>
      <header className="fm-hero mb-4">
        <h1><img src={FORMA_ART.horizontalDark} alt="FORMA by M4OS" /></h1>
        <p className="text-lg mt-4">{FORMA_TAGLINE}</p>
        <button type="button" className="fm-btn fm-btn-primary mt-6" onClick={() => setDownloading(true)}>Download FORMA</button>
      </header>
      <div className="fm-grid fm-grid-pairs mb-4">
        {DOES.map(([title, text]) => (
          <section key={title} className="fm-card">
            <h2 className="text-base font-bold">{title}</h2>
            <p className="text-sm fm-muted">{text}</p>
          </section>
        ))}
      </div>
      <section className="fm-light" aria-labelledby="forma-review">
        <img src={FORMA_ART.horizontalLight} alt="" />
        <h2 id="forma-review" className="text-base font-bold mt-4">Engineering review is required</h2>
        <p className="text-sm mt-2">
          FORMA prepares a draft design. It does not approve, release for construction or authorise erection. A qualified
          engineer must check every result, the material data and the code basis for the project.
        </p>
      </section>
      <FormaDownloadDrawer open={downloading} onClose={() => setDownloading(false)} />
    </div>
  );
}
