import type { ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { AppWordmark } from './AppWordmark';

const Art = ({ icon }: { icon: string }) => <img src={icon} alt="" width={64} height={64} />;

/** An M4OS app to open, with its own icon in the same size and frame as the ones to get. */
export function AppLink({ icon, name, to, title }: { icon: string; name: string; to: string; title?: string }) {
  return (
    <Link to={to} className="app-tile" title={title} aria-label={title}>
      <span className="app-tile-art"><Art icon={icon} /></span>
      <span className="app-tile-name"><AppWordmark name={name} /></span>
    </Link>
  );
}

/** An app to get, shown as it will sit on the phone: its own icon, with an arrow that keeps dropping into a tray. */
export function AppTile({ icon, name, className = '', ...button }: { icon: string; name: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`app-tile ${className}`} {...button}>
      <span className="app-tile-art">
        <Art icon={icon} />
        <span className="app-tile-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <g className="app-tile-arrow"><path d="M12 4v10M7.500 9.500 12 14l4.500-4.500" /></g>
            <path d="M6 19.500h12" />
          </svg>
        </span>
      </span>
      <span className="app-tile-name"><AppWordmark name={name} /></span>
    </button>
  );
}
