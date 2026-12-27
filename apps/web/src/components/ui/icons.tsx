/**
 * Shared stroke icons used across pages. Each icon takes a `className` for
 * sizing and colour, and an optional `strokeWidth` where callers need a
 * lighter or heavier line. Icons used by a single screen stay local to it
 * (the sidebar's set is in components/layout/nav-icons.tsx, on StrokeIcon).
 */
import type { ReactNode } from 'react';

export interface IconProps {
  className?: string;
  strokeWidth?: number | string;
}

/** The base every stroke icon is drawn on. `round` gives every line round caps and joins. */
export function StrokeIcon({
  className = 'w-4 h-4',
  strokeWidth = 2,
  round = false,
  children,
}: IconProps & { round?: boolean; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap={round ? 'round' : undefined} strokeLinejoin={round ? 'round' : undefined}
    >
      {children}
    </svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function UploadIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 16V4M7 9l5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </StrokeIcon>
  );
}

/** Chevron pointing left, used for "back" links in detail panels. */
export function ChevronLeftIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

/** Arrow pointing left, used for "back" buttons in full-screen viewers. */
export function ArrowLeftIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function PaperclipIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M21 12.5l-8.5 8.5a4 4 0 01-5.7-5.7L15.3 6.8a2.7 2.7 0 013.8 3.8L10.6 19a1.3 1.3 0 01-1.9-1.9l7.5-7.5" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

export function BuildingIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M8 7h2M14 7h2M8 11h2M14 11h2M8 15h2M14 15h2" strokeLinecap="round" />
    </StrokeIcon>
  );
}

export function LevelIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M3 12h18M3 12l4-4M3 12l4 4" strokeLinecap="round" strokeLinejoin="round" />
    </StrokeIcon>
  );
}

/** Horizontal "more actions" dots; filled rather than stroked. */
export function DotsIcon({ className = 'w-5 h-5' }: Pick<IconProps, 'className'>) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="currentColor">
      <circle cx="5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="19" cy="12" r="1.6" />
    </svg>
  );
}
