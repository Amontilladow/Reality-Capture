import { createPortal } from 'react-dom';
import type { DocInfo } from '../../../lib/forma/types';
import { FORMA_ART } from '../brand';
import { PartyLogos, SignBlock, TitleBlock } from './Doc';
import { useCompany } from './docHooks';

export interface Sheet {
  title: string;
  body: React.ReactNode;
}

/** White A4 sheets over the page. "Print" gives a vector PDF from the browser. */
export function Sheets({ name, doc, result, sheets, onClose }: { name: string; doc?: DocInfo; result: string; sheets: Sheet[]; onClose: () => void }) {
  const logo = useCompany()?.logoUrl;
  return createPortal(
    <div className="fm fm-report" role="dialog" aria-modal="true" aria-label="Drawing and calculation report">
      <div className="fm-report-bar">
        <button type="button" className="fm-btn fm-btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        <button type="button" className="fm-btn" onClick={onClose}>Close</button>
      </div>
      {sheets.map((s) => (
        <section key={s.title} className="fm-sheet">
          <header className="fm-sheet-head">
            <img src={FORMA_ART.horizontalLight} alt="FORMA by M4OS" />
            <h2>{s.title}</h2>
            {logo && <img className="fm-company-logo" src={logo} alt="Company logo" />}
          </header>
          <PartyLogos doc={doc} />
          <TitleBlock doc={doc} element={name} />
          <SignBlock doc={doc} />
          {s.body}
          <p className="fm-nfc">NOT FOR CONSTRUCTION. Draft for engineering review; {result}.</p>
        </section>
      ))}
    </div>,
    document.body,
  );
}
