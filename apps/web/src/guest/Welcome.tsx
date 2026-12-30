import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@sento/core';
import { settings } from '../api/settings.ts';
import { useMutation } from '@tanstack/react-query';
import { useApi, useSessionAction } from '../api/context.tsx';
import { Candle, Dish, Fork, Glass, Knife } from '../art/Tabletop.tsx';
import { useText } from '../i18n/index.tsx';
import { useArrive } from '../ui/arrive.ts';
import { AppFrame, Button, Field, useExplain } from '../ui/kit.tsx';
import { LegalLinks, useLinks } from '../ui/links.tsx';
import { Wordmark } from '../ui/Logo.tsx';

function TableScene() {
  return (
    <svg className="welcome-scene" viewBox="0 0 400 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <Dish kind="pasta" x={96} y={92} r={86} turn={-12} />
      <Dish kind="rijsttafel" x={300} y={148} r={94} turn={10} />
      <Dish kind="mezze" x={118} y={300} r={98} turn={20} />
      <Dish kind="sushi" x={330} y={356} r={82} turn={-8} />
      <Glass kind="wine" x={206} y={36} r={34} /><Glass kind="zero" x={226} y={248} r={32} turn={20} /><Glass kind="mojito" x={22} y={196} r={34} />
      <Candle x={204} y={150} r={17} />
      <Fork t="translate(222 340) rotate(-6) scale(.72)" /><Knife t="translate(14 60) rotate(8) scale(.72)" />
    </svg>
  );
}

declare global {
  interface Window {
    google?: { accounts: { id: { initialize(o: object): void; renderButton(el: HTMLElement, o: object): void } } };
  }
}

/** Google draws its own button and hands us a signed token; the server checks the signature. */
function GoogleButton({ onToken }: { onToken: (idToken: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const clientId = settings.google;
  useEffect(() => {
    if (!clientId) return;
    const start = () => {
      if (!box.current) return; // gone to another screen while Google was loading
      window.google!.accounts.id.initialize({ client_id: clientId, callback: (r: { credential: string }) => onToken(r.credential) });
      // As wide as the button under it. Google allows 200 to 400.
      const width = Math.max(200, Math.min(400, box.current.clientWidth));
      window.google!.accounts.id.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', locale: 'en', width });
    };
    if (window.google) return start();
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = start;
    document.head.append(script);
  }, [clientId, onToken]);
  return clientId ? <div ref={box} className="google-button" /> : null;
}

/** `onLook` is for somebody who first wants to see what there is. */
export function Welcome({ host = false, onLook }: { host?: boolean; onLook?: () => void }) {
  const api = useApi();
  const t = useText();
  const links = useLinks();
  const explain = useExplain();
  const [form, setForm] = useState<'none' | 'join' | 'enter' | 'forgot' | 'sent'>('none');
  const [fields, setFields] = useState({ name: '', email: '', password: '' });
  const google = useSessionAction((a, token: string | undefined) => a.signInWithGoogle(token));
  const email = useSessionAction((a, join: boolean): Promise<Session> => (join ? a.signUp(fields) : a.signIn(fields)));
  const demo = api.mode === 'demo';
  const field = (name: keyof typeof fields) => ({ value: fields[name], onChange: (e: { target: { value: string } }) => setFields((v) => ({ ...v, [name]: e.target.value })) });
  const forgot = useMutation({ mutationFn: () => api.real!.forgotPassword(fields.email), onSuccess: () => setForm('sent') });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form === 'forgot') forgot.mutate();
    else email.mutate(form === 'join');
  };
  const failed = google.error ?? email.error ?? forgot.error;
  const panel = useRef<HTMLElement>(null);
  useArrive(panel, form);

  return (
    <div className="welcome">
      <TableScene />
      <main className="welcome-panel" ref={panel} tabIndex={-1}>
        <div className="welcome-top"><Wordmark size={34} /></div>
        {form === 'none' ? (
          <>
            <h1>{t(host ? 'welcome.host_title' : 'welcome.title')}</h1>
            <p>{t(host ? 'welcome.host_text' : 'welcome.text')}</p>
            {demo ? <Button wide icon="user" busy={google.isPending} onClick={() => google.mutate(undefined)}>{t('welcome.google')}</Button> : <GoogleButton onToken={google.mutate} />}
            <Button wide {...(demo || settings.google ? { kind: 'line' as const } : {})} onClick={() => setForm('join')}>{t('welcome.email')}</Button>
            {onLook ? <Button wide kind="soft" icon="search" onClick={onLook}>{t('welcome.look')}</Button> : null}
            <div className="welcome-links">
              {demo ? null : <button type="button" className="text-link" onClick={() => setForm('enter')}>{t('welcome.have')}</button>}
              {host ? <a className="text-link" href={links.guest}>{t('welcome.to_guest')}</a> : links.venue ? <a className="text-link" href={links.venue}>{t('welcome.to_host')}</a> : null}
              {links.tour ? <a className="text-link" href={links.tour}>{t('welcome.tour')}</a> : null}
            </div>
            {demo ? <p className="fine">{t('welcome.demo')}</p> : <div className="welcome-legal"><p className="fine">{t('legal.agree')}</p><LegalLinks /></div>}
          </>
        ) : form === 'sent' ? (
          <><h1>{t('forgot.title')}</h1><p>{t('forgot.sent')}</p><Button wide kind="line" onClick={() => setForm('enter')}>{t('kit.back')}</Button></>
        ) : form === 'forgot' ? (
          <form onSubmit={submit}>
            <h1>{t('forgot.title')}</h1><p>{t('forgot.text')}</p>
            <Field label={t('welcome.address')}>{(id) => <input id={id} type="email" required autoComplete="email" {...field('email')} />}</Field>
            <Button wide type="submit" busy={forgot.isPending}>{t('forgot.send')}</Button>
            <button type="button" className="text-link" onClick={() => setForm('enter')}>{t('kit.back')}</button>
          </form>
        ) : (
          <form onSubmit={submit}>
            <h1>{form === 'join' ? t('welcome.join') : t('welcome.enter')}</h1>
            {form === 'join' ? <Field label={t('welcome.name')}>{(id) => <input id={id} required autoComplete="name" maxLength={80} {...field('name')} />}</Field> : null}
            <Field label={t('welcome.address')}>{(id) => <input id={id} type="email" required autoComplete="email" {...field('email')} />}</Field>
            {demo ? <p className="fine">{t('welcome.no_password')}</p> : (
              <Field label={t('welcome.password')} hint={form === 'join' ? t('welcome.password_hint') : undefined}>
                {(id) => <input id={id} type="password" required minLength={form === 'join' ? 10 : 1} autoComplete={form === 'join' ? 'new-password' : 'current-password'} {...field('password')} />}
              </Field>
            )}
            <Button wide type="submit" busy={email.isPending}>{form === 'join' ? t('welcome.create') : t('welcome.enter')}</Button>
            <div className="welcome-links"><button type="button" className="text-link" onClick={() => setForm('none')}>{t('kit.back')}</button>
              {form === 'enter' && settings.mail ? <button type="button" className="text-link" onClick={() => setForm('forgot')}>{t('welcome.forgot')}</button> : null}</div>
          </form>
        )}
        {failed ? <p className="error" role="alert">{explain(failed)}</p> : null}
      </main>
    </div>
  );
}

/** Where the link in the mail leads. */
export function ResetPassword({ token }: { token: string }) {
  const api = useApi();
  const t = useText();
  const links = useLinks();
  const explain = useExplain();
  const [password, setPassword] = useState('');
  const save = useMutation({ mutationFn: () => api.real!.resetPassword(token, password), onSuccess: () => location.replace(links.guest) });
  return (
    <AppFrame className="guest is-welcome" mode="day">
      <div className="welcome"><TableScene />
        <main className="welcome-panel"><div className="welcome-top"><Wordmark size={34} /></div>
          <form onSubmit={(e) => (e.preventDefault(), save.mutate())}>
            <h1>{t('reset.title')}</h1>
            <Field label={t('welcome.password')} hint={t('welcome.password_hint')}>{(id) => <input id={id} type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
            <Button wide type="submit" busy={save.isPending || save.isSuccess}>{t('reset.save')}</Button>
            {save.error ? <p className="error" role="alert">{explain(save.error)}</p> : null}
          </form>
        </main>
      </div>
    </AppFrame>
  );
}
