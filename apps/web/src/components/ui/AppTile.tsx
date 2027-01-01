import type { ButtonHTMLAttributes } from 'react';

/** An app to get, shown as it will sit on the phone: its own icon, with an arrow that keeps dropping into a tray. */
export function AppTile({ icon, name, className = '', ...button }: { icon: string; name: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`app-tile ${className}`} {...button}>
      <span className="app-tile-art">
        <img src={icon} alt="" width={64} height={64} />
        <span className="app-tile-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <g className="app-tile-arrow"><path d="M12 4v10M7.500 9.500 12 14l4.500-4.500" /></g>
            <path d="M6 19.500h12" />
          </svg>
        </span>
      </span>
      <span className="app-tile-name">{name}</span>
    </button>
  );
}
