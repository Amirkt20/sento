import { useState } from 'react';
import { REPORT_REASONS, type ReportReason } from '@sento/core';
import { useApi, useSession } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { Button, Chip, Field, Sheet, useRun, useSay } from '../ui/kit.tsx';

/** Anybody may say that something is wrong with a place, also without an account. A person looks at it, and they hear what came of it. */
export function ReportLink({ venueId }: { venueId: string }) {
  const t = useText();
  const { real } = useApi();
  const known = Boolean(useSession().data);
  const say = useSay();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [text, setText] = useState('');
  const [email, setEmail] = useState('');
  const [busy, run] = useRun();
  if (!real) return null;
  const send = async () => {
    const ok = await run(() => real.report(venueId, { reason: reason!, text: text.trim(), ...(email.trim() ? { email: email.trim() } : {}) }));
    if (!ok) return;
    say(t(known || email.trim() ? 'report.done_answer' : 'report.done'), 'good');
    setOpen(false);
    setText('');
    setReason(null);
  };
  return (
    <>
      <button type="button" className="text-link" onClick={() => setOpen(true)}>{t('report.link')}</button>
      {open ? (
        <Sheet title={t('report.title')} onClose={() => setOpen(false)} footer={<Button wide busy={busy} disabled={!reason || (reason === 'other' && !text.trim())} onClick={send}>{t('report.send')}</Button>}>
          <div className="chips big" role="group" aria-label={t('report.title')}>{REPORT_REASONS.map((r) => <Chip key={r} on={r === reason} onClick={() => setReason(r)}>{t(`report.${r}`)}</Chip>)}</div>
          <Field label={t('report.text')}>{(id) => <textarea id={id} rows={3} maxLength={1000} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />}</Field>
          {known ? <p className="hint">{t('report.known')}</p> : <Field label={t('report.email')} hint={t('report.email_hint')}>{(id) => <input id={id} type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>}
        </Sheet>
      ) : null}
    </>
  );
}
