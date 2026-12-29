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
  /** What we keep about people, and what we agree on. Null in the preview, which keeps nothing and agrees on nothing. */
  legal: { privacy: string; terms: string } | null;
  join: (token: string) => string;
  /** Whether a link still works on somebody else's phone. */
  shareable: boolean;
}

export const LIVE_LINKS: Links = { guest: '/', venue: '/venue-app', tour: '/tour', legal: { privacy: '/privacy', terms: '/terms' }, join: (token) => `${location.origin}/join/${token}`, shareable: true };
const LinksContext = createContext<Links>(LIVE_LINKS);
export const LinksProvider = LinksContext.Provider;
export const useLinks = (): Links => useContext(LinksContext);

/** These open next to the app, so that nothing somebody has typed gets lost. */
export function LegalLinks({ only }: { only?: 'privacy' | 'terms' }) {
  const t = useText();
  const { legal } = useLinks();
  if (!legal) return null;
  const aside = { className: 'text-link', target: '_blank', rel: 'noopener' };
  return (
    <div className="welcome-links">
      {only === 'terms' ? null : <a {...aside} href={legal.privacy}>{t('privacy.title')}</a>}
      {only === 'privacy' ? null : <a {...aside} href={legal.terms}>{t('terms.title')}</a>}
      {settings.contact && !only ? <a className="text-link" href={`mailto:${settings.contact}`}>{t('legal.contact')}</a> : null}
    </div>
  );
}
