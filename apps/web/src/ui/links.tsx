import { createContext, useContext } from 'react';

/** Where the parts of the product live. The preview and the live site keep them at different addresses. */
export interface Links {
  guest: string;
  /** Null inside the tour, where the venue's side is already on the page. */
  venue: string | null;
  /** Both apps on one page, with a clock that can be moved. */
  tour: string | null;
  join: (token: string) => string;
  /** Whether a link still works on somebody else's phone. */
  shareable: boolean;
}

export const LIVE_LINKS: Links = { guest: '/', venue: '/venue-app', tour: '/tour', join: (token) => `${location.origin}/join/${token}`, shareable: true };
const LinksContext = createContext<Links>(LIVE_LINKS);
export const LinksProvider = LinksContext.Provider;
export const useLinks = (): Links => useContext(LinksContext);
