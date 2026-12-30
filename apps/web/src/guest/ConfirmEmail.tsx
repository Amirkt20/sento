import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { GuestProfile, RealWorld } from '@sento/core';
import { useSessionAction } from '../api/context.tsx';
import { settings } from '../api/settings.ts';
import { useText } from '../i18n/index.tsx';
import { Button, Field, useRun, useSay } from '../ui/kit.tsx';

/** Whether there is something to confirm: only once our mail reaches everybody, and only for addresses that somebody typed. */
export const mayConfirm = (real: RealWorld | undefined, profile: GuestProfile): real is RealWorld => real !== undefined && settings.mail && !profile.emailConfirmed;

/** Six digits from a mail. `onExcused`: our own mail does not work right now, and that is not the guest's fault. */
export function ConfirmEmail({ real, email, onExcused }: { real: RealWorld; email: string; onExcused?: () => void }) {
  const t = useText();
  const say = useSay();
  const [to, setTo] = useState(email);
  const [other, setOther] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, run] = useRun();
  const confirm = useSessionAction((_, digits: string) => real.confirmEmail(digits));
  const send = (input: { email: string; again?: boolean }) => run(async () => {
    const { sent } = await real.sendCode(input);
    if (!sent) return onExcused ? onExcused() : say(t('email.down'), 'bad');
    setTo(input.email);
    setOther(null);
    setCode('');
    if (input.again || input.email !== to) say(t('email.sent_again', { email: input.email }), 'good');
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) void send({ email });
    first.current = false;
  });
  const check = (digits: string) => run(async () => {
    await confirm.mutateAsync(digits);
    say(t('email.done'), 'good');
  }).then((right) => right || setCode(''));

  if (other !== null) {
    return (
      <form className="confirm-email" onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void send({ email: other.trim() });
      }}>
        <Field label={t('email.other_label')}>{(id) => <input id={id} type="email" required maxLength={254} autoComplete="email" value={other} onChange={(e) => setOther(e.target.value)} />}</Field>
        <div className="two-buttons"><Button kind="line" onClick={() => setOther(null)}>{t('kit.cancel')}</Button><Button type="submit" busy={busy}>{t('email.send')}</Button></div>
      </form>
    );
  }
  return (
    <form className="confirm-email" onSubmit={(e) => {
      e.preventDefault();
      void check(code);
    }}>
      <Field label={t('email.code')} hint={t('email.sent', { email: to })}>{(id) => (
        <input id={id} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required placeholder="000000" value={code} onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '');
          setCode(digits);
          if (digits.length === 6 && !busy) void check(digits);
        }} />
      )}</Field>
      <Button type="submit" kind="soft" busy={busy} disabled={code.length < 6}>{t('email.check')}</Button>
      <div className="host-links">
        <button type="button" className="text-link" onClick={() => void send({ email: to, again: true })}>{t('email.again')}</button>
        <button type="button" className="text-link" onClick={() => setOther(to)}>{t('email.other')}</button>
      </div>
    </form>
  );
}
