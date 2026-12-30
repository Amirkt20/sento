import { useState } from 'react';
import { dialOf, postcodeOf, SentoError, tidyContact, websiteOf, type Contact, type Market } from '@sento/core';
import { useText } from '../i18n/index.tsx';
import { Field } from '../ui/kit.tsx';

export const NO_CONTACT: Contact = { street: '', postcode: '', phone: '', website: '' };

/** Whether it can be kept like this. */
export function goodContact(c: Contact, { country }: Market): boolean {
  try {
    return Boolean(tidyContact(c, country));
  } catch (e) {
    if (e instanceof SentoError) return false;
    throw e;
  }
}

/** Where guests find a place, and the number they ring. We only say that something cannot be right once somebody has left the field. */
export function ContactFields({ value, market: { country }, onChange }: { value: Contact; market: Market; onChange: (c: Contact) => void }) {
  const t = useText();
  const [left, setLeft] = useState<Partial<Record<keyof Contact, boolean>>>({});
  const wrong: Record<keyof Contact, string | null> = {
    street: null,
    postcode: value.postcode.trim() && !postcodeOf(value.postcode, country) ? t('contact.wrong_postcode') : null,
    phone: value.phone.trim() && !dialOf(value.phone, country) ? t('contact.wrong_phone') : null,
    website: value.website.trim() && !websiteOf(value.website) ? t('contact.wrong_website') : null,
  };
  const input = (key: keyof Contact, more: { hint?: string; type?: string; autoComplete: string; maxLength: number }) => {
    const { hint, ...rest } = more;
    return (
      <Field label={t(`contact.${key}`)} {...(hint ? { hint } : {})} error={left[key] ? wrong[key] : null}>
        {(id) => <input id={id} {...rest} dir="auto" value={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value })} onBlur={() => setLeft((now) => ({ ...now, [key]: true }))} />}
      </Field>
    );
  };
  return (
    <>
      <div className="two-fields street-fields">{input('street', { autoComplete: 'street-address', maxLength: 100 })}{input('postcode', { autoComplete: 'postal-code', maxLength: 12 })}</div>
      {input('phone', { hint: t('contact.phone_hint'), type: 'tel', autoComplete: 'tel', maxLength: 30 })}
      {input('website', { type: 'url', autoComplete: 'url', maxLength: 200 })}
    </>
  );
}
