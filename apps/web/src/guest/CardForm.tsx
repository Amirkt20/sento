import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { SentoError, type Minor } from '@sento/core';
import textFont from '@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2?url';
import { settings } from '../api/settings.ts';
import { useText } from '../i18n/index.tsx';

// The payment form is Stripe's own, in Stripe's own frame. Card numbers never
// touch this page or our servers, which keeps both out of PCI scope.

interface StripeElements {
  create(kind: 'payment', options: object): { mount(at: HTMLElement): void; destroy(): void; on(event: 'loaderror', fn: () => void): void };
  submit(): Promise<{ error?: { type: string; message?: string } }>;
}
interface StripeJs {
  elements(options: object): StripeElements;
  createConfirmationToken(options: object): Promise<{ confirmationToken?: { id: string }; error?: { message?: string } }>;
  handleNextAction(options: { clientSecret: string }): Promise<{ error?: { message?: string } }>;
}
declare global {
  interface Window {
    Stripe?: (key: string, options?: object) => StripeJs;
  }
}

/** Most people here pay with iDEAL, so it comes first. Stripe leaves out what the guest's phone or your account cannot do. */
const ORDER = ['ideal', 'apple_pay', 'google_pay', 'card', 'bancontact'];

/** Without a key the server runs with pretend payments, and there is nothing to fill in. */
export const takesMoney = (): boolean => settings.stripe !== null;

let loading: Promise<StripeJs> | null = null;
function loadStripe(): Promise<StripeJs> {
  loading ??= new Promise<StripeJs>((done, fail) => {
    const script = document.createElement('script');
    // The version that goes with the one the server speaks.
    script.src = 'https://js.stripe.com/endive/stripe.js';
    // With a test key Stripe adds a button of its own to the page, for developers. It lies over ours.
    const options = { developerTools: { assistant: { enabled: false } } };
    script.onload = () => (window.Stripe ? done(window.Stripe(settings.stripe!, options)) : fail(new Error('Stripe did not start')));
    script.onerror = () => fail(new Error('Stripe did not load'));
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = null; // so that "Try again" tries again
    throw error;
  });
  return loading;
}

/** The bank wants the guest to approve this payment: shows its window, or goes to its page and back. */
export async function approvePayment(clientSecret: string): Promise<void> {
  const { error } = await (await loadStripe()).handleNextAction({ clientSecret });
  if (error) throw new SentoError('payment_failed', error.message);
}

export interface CardHandle {
  /** What the server needs to charge the guest, or null when the form is not complete yet. The form says what is missing. */
  token: () => Promise<string | null>;
}

export function CardForm({ amount, currency, guest, returnUrl, ref }: { amount: Minor; currency: string; guest: { name: string; email: string }; returnUrl: string; ref: Ref<CardHandle> }) {
  const t = useText();
  const box = useRef<HTMLDivElement>(null);
  const form = useRef<{ stripe: StripeJs; elements: StripeElements } | null>(null);
  // Some banks want a name. We know it already, so nobody has to type it.
  const known = useRef(guest);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let gone = false;
    let element: ReturnType<StripeElements['create']> | null = null;
    setFailed(false);
    loadStripe().then((stripe) => {
      if (gone) return;
      const style = getComputedStyle(box.current!);
      const ours = (name: string) => style.getPropertyValue(name).trim();
      const elements = stripe.elements({
        mode: 'payment', amount, currency: currency.toLowerCase(), locale: 'en', ...(settings.waysToPay ? { paymentMethodConfiguration: settings.waysToPay } : {}),
        // The form is a page of Stripe's inside ours, so it has to be told how things look here and fetches the letters itself.
        fonts: [{ family: 'Sento', src: `url(${new URL(textFont, location.href).href})`, weight: '100 900' }],
        appearance: { variables: {
          colorPrimary: ours('--action'), colorBackground: ours('--raise'), colorText: ours('--ink'), colorTextSecondary: ours('--ink-2'), colorTextPlaceholder: ours('--ink-2'),
          colorDanger: ours('--bad'), borderRadius: '14px', fontSizeBase: '16px', fontFamily: 'Sento, system-ui, sans-serif',
        } },
      });
      element = elements.create('payment', { layout: 'tabs', paymentMethodOrder: ORDER, defaultValues: { billingDetails: known.current } });
      element.on('loaderror', () => setFailed(true));
      element.mount(box.current!);
      form.current = { stripe, elements };
    }).catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      form.current = null;
      element?.destroy();
    };
  }, [amount, currency, attempt]);
  useImperativeHandle(ref, () => ({
    token: async () => {
      if (!form.current) return null;
      const { stripe, elements } = form.current;
      if ((await elements.submit()).error) return null;
      const { confirmationToken, error } = await stripe.createConfirmationToken({ elements, params: { return_url: returnUrl } });
      if (!confirmationToken) throw new SentoError('payment_failed', error?.message);
      return confirmationToken.id;
    },
  }), [returnUrl]);
  return (
    <>
      <div ref={box} className="card-form" hidden={failed} />
      {failed ? <p className="notice-box" role="alert">{t('checkout.card_away')} <button type="button" className="text-link" onClick={() => setAttempt((n) => n + 1)}>{t('kit.again')}</button></p> : null}
    </>
  );
}
