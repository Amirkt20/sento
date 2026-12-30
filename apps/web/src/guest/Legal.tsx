import { useEffect, type ReactNode } from 'react';
import { ACCOUNT_MIN_AGE, BRAND, KEEP_DAYS } from '@sento/core';
import { settings } from '../api/settings.ts';
import { Dish } from '../art/Tabletop.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { AppFrame } from '../ui/kit.tsx';
import { LEGAL_PAGES, LegalLinks, useLinks, type LegalPage } from '../ui/links.tsx';
import { Wordmark } from '../ui/Logo.tsx';

/** The day somebody last changed what the page says. */
const CHANGED = { privacy: '2026-12-30', terms: '2026-12-30', accessibility: '2026-12-30' };
const PLATE = { privacy: 'mezze', terms: 'pasta', accessibility: 'sushi' } as const;
const name = BRAND.name;

/** A title and what goes under it. What does not apply to this site is left out. */
type Part = [title: string, ...text: (ReactNode | false)[]];

function usePrivacy(): Part[] {
  const t = useText();
  return [
    ...(settings.company ? [[t('legal.who'), t('privacy.company', { company: settings.company, name })] as Part] : []),
    [t('privacy.what'), t('privacy.account'), t('privacy.birth', { age: ACCOUNT_MIN_AGE }), t('privacy.taste'), t('privacy.visitor'), t('privacy.saved'), t('privacy.bookings'),
      t('privacy.friends', { days: KEEP_DAYS.friends }), t('privacy.phone', { days: KEEP_DAYS.friends }), t('privacy.address', { days: KEEP_DAYS.logs }), t('privacy.problem'), t('privacy.report', { days: KEEP_DAYS.reports }), Boolean(settings.push) && t('privacy.push')],
    [t('privacy.sees'), t('privacy.venue'), t('privacy.hosts'), Boolean(settings.google) && t('privacy.google', { name }), Boolean(settings.stripe) && t('privacy.stripe'),
      (settings.addresses || Boolean(settings.mapTiles)) && t('privacy.map'), Boolean(settings.push) && t('privacy.push_sees')],
    [t('privacy.long'), t('privacy.until'), t('privacy.backups', { days: KEEP_DAYS.backups })],
    [t('privacy.cookies'), t('privacy.cookie', { days: KEEP_DAYS.signedIn }), t('privacy.kept'), Boolean(settings.stripe) && t('privacy.cookie_stripe')],
    [t('privacy.may'), t('privacy.ground')],
    [t('privacy.rights'), t('privacy.rights_text'), <>{t('privacy.complain')} <a href="https://autoriteitpersoonsgegevens.nl" rel="noreferrer">Autoriteit Persoonsgegevens</a></>],
  ];
}

function useTerms(): Part[] {
  const t = useText();
  return [
    [t('terms.what', { name }), t('terms.what_text'), settings.company && t('terms.company', { company: settings.company, name })],
    [t('terms.account'), t('terms.account_text', { age: ACCOUNT_MIN_AGE }), t('terms.account_bars')],
    [t('terms.deposit'), t('terms.deposit_amount'), t('terms.deposit_bill'), t('terms.deposit_cancel'), t('terms.deposit_change'), t('terms.deposit_late'), t('terms.deposit_venue'), t('terms.deposit_rules')],
    [t('terms.place'), t('terms.place_text'), t('terms.place_promise')],
    [t('terms.fair'), t('terms.fair_text'), t('terms.report'), t('terms.offline')],
    [t('terms.wrong'), t('terms.wrong_text', { name })],
  ];
}

/** The law asks shops to say this. What does not work yet is in here too: whoever needs to know should not have to find out. */
function useAccessibility(): Part[] {
  const t = useText();
  return [
    [t('accessibility.works'), t('accessibility.keys'), t('accessibility.reader'), t('accessibility.large'), t('accessibility.colours'), t('accessibility.calm')],
    [t('accessibility.not_yet'), t('accessibility.map'), t('accessibility.photos'), t('accessibility.english')],
    [t('accessibility.how'), t('accessibility.how_text'), t('accessibility.how_people')],
    [t('accessibility.stuck'), settings.contact ? t('accessibility.tell') : false, t('accessibility.phone'), <>{t('accessibility.complain')} <a href="https://www.consuwijzer.nl" rel="noreferrer">ACM ConsuWijzer</a></>],
  ];
}

/** What we keep about people, what we agree on with them, and for whom it works. Everybody may read these, with or without an account. */
export function Legal({ page }: { page: LegalPage }) {
  const t = useText();
  const f = useFormats();
  const links = useLinks();
  const parts = { privacy: usePrivacy(), terms: useTerms(), accessibility: useAccessibility() }[page];
  const title = t(`${page}.title`);
  useEffect(() => void (document.title = `${title} (${name})`), [title]);
  return (
    <AppFrame className="guest legal" mode="day">
      <main className="scroller">
        <header>
          <svg className="legal-art" viewBox="0 0 200 200" aria-hidden="true"><Dish kind={PLATE[page]} x={100} y={100} r={94} /></svg>
          <a href={links.guest}><Wordmark size={30} /></a>
          <h1>{title}</h1><p>{t(`${page}.intro`)}</p>
        </header>
        <article>
          {settings.realMoney ? null : <p className="legal-test">{t('checkout.test')}</p>}
          {parts.map(([heading, ...text]) => (
            <section key={heading}><h2>{heading}</h2>{text.map((x, i) => (x ? <p key={i}>{x}</p> : null))}</section>
          ))}
          {settings.contact ? <section><h2>{t('legal.questions')}</h2><p>{t('legal.write')} <a href={`mailto:${settings.contact}`}>{settings.contact}</a></p></section> : null}
          <footer><LegalLinks only={LEGAL_PAGES.filter((x) => x !== page)} /><p className="fine">{t('legal.changed', { date: f.longDay(CHANGED[page]) })}</p></footer>
        </article>
      </main>
    </AppFrame>
  );
}
