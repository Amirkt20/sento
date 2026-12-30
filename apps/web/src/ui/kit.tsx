import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { SentoError, type ErrorCode } from '@sento/core';
import { useFormats, useText, type TextKey } from '../i18n/index.tsx';
import { Icon, type IconName } from './Icon.tsx';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'main' | 'soft' | 'line' | 'text' | 'danger';
  icon?: IconName;
  busy?: boolean;
  wide?: boolean;
};

export function Button({ kind = 'main', icon, busy, wide, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} className={`button ${kind} ${wide ? 'wide' : ''} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy ? <span className="spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={18} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function IconButton({ icon, label, fill, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; fill?: boolean }) {
  return <button type="button" className="icon-button" aria-label={label} title={label} {...rest}><Icon name={icon} fill={fill} /></button>;
}

export function Chip({ on, icon, children, onClick, count, disabled }: {
  on?: boolean; icon?: IconName; children: ReactNode; onClick: () => void; count?: string; disabled?: boolean;
}) {
  return (
    <button type="button" className="chip" aria-pressed={on ?? false} onClick={onClick} disabled={disabled}>
      {icon ? <Icon name={icon} size={16} /> : null}<span>{children}</span>{count ? <small>{count}</small> : null}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string; icon?: IconName }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon ? <Icon name={o.icon} size={17} /> : null}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min = 1, max = 20, step = 1, onChange, label, show }: {
  value: number; min?: number; max?: number; step?: number; onChange: (n: number) => void; label: string; show?: (n: number) => string;
}) {
  const f = useFormats();
  const t = useText();
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => set(value - step)} disabled={value <= min} aria-label={t('kit.less')}><Icon name="minus" size={18} /></button>
      <output>{show ? show(value) : f.number(value)}</output>
      <button type="button" onClick={() => set(value + step)} disabled={value >= max} aria-label={t('kit.more')}><Icon name="plus" size={18} /></button>
    </div>
  );
}

export function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (on: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="switch-text"><b>{label}</b>{hint ? <small>{hint}</small> : null}</span><i aria-hidden="true" />
    </button>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  const note = `${id}note`;
  // Read out together with the field, not somewhere after it.
  useEffect(() => {
    const control = document.getElementById(id);
    if (error || hint) control?.setAttribute('aria-describedby', note);
    else control?.removeAttribute('aria-describedby');
    if (error) control?.setAttribute('aria-invalid', 'true');
    else control?.removeAttribute('aria-invalid');
  });
  return (
    <div className="field" data-error={error ? true : undefined}>
      <label htmlFor={id}>{label}</label>{children(id)}
      {error ? <p className="error" role="alert" id={note}>{error}</p> : hint ? <p className="hint" id={note}>{hint}</p> : null}
    </div>
  );
}

// ── Overlays belong to the app they were opened in, not to the page ──────────

const Layer = createContext<HTMLElement | null>(null);
interface Message {
  id: number;
  text: string;
  tone: 'good' | 'bad' | 'plain';
}
const Say = createContext<(text: string, tone?: Message['tone']) => void>(() => {});
export const useSay = () => useContext(Say);

export function AppFrame({ children, className, mode }: { children: ReactNode; className: string; mode: 'day' | 'night' }) {
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const next = useRef(1);
  const say = useCallback((text: string, tone: Message['tone'] = 'plain') => {
    const id = next.current++;
    setMessages((all) => [...all.slice(-1), { id, text, tone }]);
    setTimeout(() => setMessages((all) => all.filter((m) => m.id !== id)), 5200);
  }, []);
  return (
    <div className={`app ${className}`} data-mode={mode}>
      <Layer.Provider value={layer}>
        <Say.Provider value={say}>
          {children}
          <div className="messages" role="status" aria-live="polite">
            {messages.map((m) => <p key={m.id} data-tone={m.tone}>{m.tone === 'good' ? <Icon name="check" size={18} /> : null}{m.text}</p>)}
          </div>
          <div ref={setLayer} />
        </Say.Provider>
      </Layer.Provider>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]),select,textarea,[tabindex="0"]';

export function Sheet({ title, onClose, children, footer, tall }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; tall?: boolean }) {
  const layer = useContext(Layer);
  const t = useText();
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!layer) return;
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (!box.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab') return;
      const items = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const [first, last] = [items[0], items.at(-1)];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      before?.focus?.({ preventScroll: true });
    };
  }, [layer]);

  if (!layer) return null;
  return createPortal(
    <div className="sheet-layer">
      <div className="sheet-shade" onClick={onClose} />
      <div className={`sheet ${tall ? 'tall' : ''}`} ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header role="none"><h2 id={id}>{title}</h2><IconButton icon="close" label={t('kit.close')} onClick={onClose} /></header>
        <div className="sheet-body">{children}</div>
        {footer ? <footer role="none">{footer}</footer> : null}
      </div>
    </div>,
    layer,
  );
}

/** Every code has a sentence of its own: the compiler finds the one that is missing. */
const ERRORS: Record<ErrorCode, TextKey> = {
  table_taken: 'error.table_taken', hold_expired: 'error.hold_expired', age_restricted: 'error.age_restricted', payment_failed: 'error.payment_failed',
  not_allowed_now: 'error.not_allowed_now', wrong_code: 'error.wrong_code', offline: 'error.offline', email_taken: 'error.email_taken',
  wrong_password: 'error.wrong_password', rate_limited: 'error.rate_limited', forbidden: 'error.forbidden', floor_invalid: 'error.floor_invalid',
  table_has_bookings: 'error.table_has_bookings', not_table_service: 'error.not_table_service', invalid: 'error.invalid', server: 'error.server',
  too_late_for_another_day: 'change.today_only', deposit_too_low: 'error.deposit_too_low', table_full: 'error.table_full', seat_taken: 'error.seat_taken', link_expired: 'error.link_expired', photo_refused: 'error.photo_refused', no_room: 'error.no_room', one_at_a_time: 'error.one_at_a_time',
  double_booked: 'error.double_booked', many_booked: 'error.many_booked', many_waits: 'error.many_waits', kitchen_full: 'error.kitchen_full', too_soon: 'error.too_soon', confirm_email: 'error.confirm_email', wrong_digits: 'error.wrong_digits',
  still_taken: 'error.still_taken', closed_that_day: 'error.closed_that_day', not_found: 'error.not_found', unauthorized: 'error.unauthorized',
};

/** Turn any failure into a sentence that says what to do next. */
export function useExplain(): (error: unknown) => string {
  const t = useText();
  const f = useFormats();
  return useCallback((error) => {
    const e = error instanceof SentoError ? error : null;
    const names = (e?.data.venues ?? e?.data.labels ?? []) as string[];
    const key = e?.data.venues ? 'error.own_venues' : e?.data.field === 'registration' ? 'error.registration' : (e && ERRORS[e.code]) || 'error.other';
    return t(key, { age: Number(e?.data.age ?? 0), n: Number(e?.data.count ?? 0), tables: f.list(names.map(String)) });
  }, [t, f]);
}

/** Hands an async action to a button: shows it is busy, and says what went wrong. */
export function useRun(): [busy: boolean, run: (work: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const say = useSay();
  const explain = useExplain();
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      say(explain(error), 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  }, [say, explain]);
  return useMemo(() => [busy, run], [busy, run]);
}

export function Loading() {
  const t = useText();
  return <div className="loading" role="status"><span className="spinner" aria-hidden="true" /><span className="sr">{t('kit.loading')}</span></div>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children ? <p>{children}</p> : null}{action}</div>;
}

/** It did not come through. No screen may say then that there is nothing: somebody would believe it. */
export function Failed({ again }: { again: () => unknown }) {
  const t = useText();
  return <Empty title={t('error.load')} action={<Button onClick={() => void again()}>{t('kit.again')}</Button>} />;
}
