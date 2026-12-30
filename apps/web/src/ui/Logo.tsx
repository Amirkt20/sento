import { BRAND } from '@sento/core';

/** A table from above with four seats. One of them is yours. */
export function Mark({ size = 28, seat = 'var(--action)' }: { size?: number; seat?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="13.4" fill="none" stroke="currentColor" strokeWidth="8.6" />
      <rect x="22.5" y="4" width="19" height="6.6" rx="3.3" fill="currentColor" />
      <rect x="22.5" y="53.4" width="19" height="6.6" rx="3.3" fill="currentColor" />
      <rect x="4" y="22.5" width="6.6" height="19" rx="3.3" fill="currentColor" />
      <rect x="53.4" y="22.5" width="6.6" height="19" rx="3.3" fill={seat} />
    </svg>
  );
}

export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <span className="wordmark" style={{ fontSize: size }} role="img" aria-label={BRAND.name}>
      <span aria-hidden="true">{BRAND.name.toLowerCase().slice(0, -1)}</span>
      <Mark size={size * 0.98} />
    </span>
  );
}
