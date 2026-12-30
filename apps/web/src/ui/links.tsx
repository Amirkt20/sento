import { createContext, useContext } from 'react';
import { settings } from '../api/settings.ts';
import { useText } from '../i18n/index.tsx';

/** Where the parts of the product live. The preview and the live site keep them at different addresses. */
export interface Links {
  guest: string;
  /** Null inside the tour, where the venue's side is already on the page. */
  venue: string | null;
  /** Both apps on one page, with a clock that can be moved. */
  tour: string | null;
  /** What we keep about people, what we agree on, and for whom it works. Null in the preview, which keeps nothing and agrees on nothing. */
  legal: Record<LegalPage, string> | null;
  join: (token: string) => string;
  /** Whether a link still works on somebody else's phone. */
  shareable: boolean;
}

export const LEGAL_PAGES = ['privacy', 'terms', 'accessibility'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

export const LIVE_LINKS: Links = { guest: '/', venue: '/venue-app', tour: '/tour', legal: { privacy: '/privacy', terms: '/terms', accessibility: '/accessibility' }, join: (token) => `${location.origin}/join/${token}`, shareable: true };
const LinksContext = createContext<Links>(LIVE_LINKS);
export const LinksProvider = LinksContext.Provider;
export const useLinks = (): Links => useContext(LinksContext);

/** These open next to the app, so that nothing somebody has typed gets lost. */
export function LegalLinks({ only = LEGAL_PAGES }: { only?: readonly LegalPage[] }) {
  const t = useText();
  const { legal } = useLinks();
  if (!legal) return null;
  const aside = { className: 'text-link', target: '_blank', rel: 'noopener' };
  return (
    <div className="welcome-links">
      {only.map((page) => <a key={page} {...aside} href={legal[page]}>{t(`${page}.title`)}</a>)}
      {settings.contact && only === LEGAL_PAGES ? <a className="text-link" href={`mailto:${settings.contact}`}>{t('legal.contact')}</a> : null}
    </div>
  );
}
