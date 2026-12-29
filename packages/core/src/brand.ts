/**
 * The product name. If a trademark search rules it out, change it here and every
 * screen and email follows. Three files cannot read this one and have the name
 * too: apps/web/index.html, apps/web/public/manifest.webmanifest, and the
 * sender's address (MAIL_FROM) in infra/terraform/main.tf.
 */
export const BRAND = {
  name: 'Sento',
  /** Used in token issuers, cookie names and metric prefixes. */
  slug: 'sento',
  /** Minutes a table is kept for a guest who is paying the deposit. */
  holdMinutes: 7,
  /** Longer for somebody on the waiting list: they are not looking at the app when their table comes free. */
  waitlistHoldMinutes: 10,
} as const;
