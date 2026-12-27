/**
 * The sidebar's and phone tab bar's icons, on the shared StrokeIcon base
 * (components/ui/icons.tsx). Most use the lighter 1.6 line of the menu.
 */
import { StrokeIcon, type IconProps } from '../ui/icons';

export function IconCheckList(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconCog(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconChevron(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconLibrary(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2V5zM4 19a2 2 0 0 1 2-2h12M9 7h5" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconVault(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <rect x="4" y="10" width="16" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

// GIS preparation: a globe, so it no longer shares Floor plans' map icon.
export function IconGlobe(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconScan(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8" />
    </StrokeIcon>
  );
}

export function IconMeetings(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <rect x="3" y="6" width="12" height="12" rx="2" /><path d="M15 10.5l6-3v9l-6-3" />
    </StrokeIcon>
  );
}

export function IconScript(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 12h8M8 15h5" />
    </StrokeIcon>
  );
}

export function IconRemote(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" />
    </StrokeIcon>
  );
}

export function IconGrid(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="8" rx="1" />
      <rect x="3" y="13" width="8" height="8" rx="1" /><rect x="13" y="13" width="8" height="8" rx="1" />
    </StrokeIcon>
  );
}

export function IconLayers(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function IconCamera(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M4 8h3l2-2h6l2 2h3v11H4z" strokeLinejoin="round" /><circle cx="12" cy="13.5" r="3.2" />
    </StrokeIcon>
  );
}

export function IconFlag(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M5 3v18" strokeLinecap="round" /><path d="M5 4h13l-3 4 3 4H5" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconDrawingStack(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <rect x="6" y="3" width="14" height="14" rx="1.5" />
      <path d="M4 7v12a1.5 1.5 0 0 0 1.5 1.5H17" />
    </StrokeIcon>
  );
}

export function IconQuestion(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 014.9.8c0 1.7-2.4 2-2.4 3.7" strokeLinecap="round" />
      <circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function IconTag(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M12 3h6a3 3 0 013 3v6l-9 9-9-9 9-9z" strokeLinejoin="round" />
      <circle cx="16" cy="8" r="1.5" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

// Document-with-alert-mark: distinct from a checklist pass/fail icon and
// IconShield (Risk) since NCR/SOR is neither: a formal flagged report, not
// a checklist and not the risk score itself.
export function IconQaqc(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" strokeLinejoin="round" />
      <path d="M12 9v4" strokeLinecap="round" />
      <circle cx="12" cy="16" r="0.9" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function IconSpark(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" strokeLinejoin="round" />
      <path d="M19 15l0.8 2.2L22 18l-2.2 0.8L19 21l-0.8-2.2L16 18l2.2-0.8L19 15z" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconGauge(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M12 20a8 8 0 1 1 8-8" strokeLinecap="round" />
      <path d="M12 12l4-4" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function IconShield(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6z" strokeLinejoin="round" />
      <path d="M12 8v5" strokeLinecap="round" />
      <circle cx="12" cy="16" r="0.6" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function IconTrending(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <path d="M3 17l6-6 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 7h6v6" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconKey(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M17 6l3 3M14 9l2 2" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconMail(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function IconConvert(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <path d="M4 8h12l-3-3M20 16H8l3 3" />
      <path d="M19 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6zM5 17.5l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z" />
    </StrokeIcon>
  );
}

export function IconPeditor(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} round {...props}>
      <path d="M6 3h8l4 4v6" />
      <path d="M14 3v4h4M6 3v18h6" />
      <path d="M14 21l6-6M17 15l3 3M9 9h4M9 13h3" />
    </StrokeIcon>
  );
}

export function IconShare(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.6} {...props}>
      <circle cx="18" cy="5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="19" r="2.5" />
      <path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.8} {...props}>
      <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function IconClose(props: IconProps) {
  return (
    <StrokeIcon strokeWidth={1.8} {...props}>
      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </StrokeIcon>
  );
}
