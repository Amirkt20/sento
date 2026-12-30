import { useState } from 'react';
import { BRAND, type RealWorld } from '@sento/core';
import { ability, isBlocked, isOn, turnOff, turnOn, type Side } from '../api/push.ts';
import { useApi } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { Icon } from './Icon.tsx';
import { Button, Switch, useRun, useSay } from './kit.tsx';

function useNotify(side: Side) {
  const t = useText();
  const say = useSay();
  const [on, setOn] = useState(() => isOn(side));
  const [busy, run] = useRun();
  return {
    on, busy,
    set: (real: RealWorld, wanted: boolean) => run(async () => {
      if (wanted && !await turnOn(real, side)) return say(t('push.blocked'), 'bad');
      if (!wanted) await turnOff(real, side);
      setOn(wanted);
      say(t(wanted ? 'push.done' : 'push.off'), 'good');
    }),
  };
}

/** On the page with somebody's own choices. */
export function NotifySwitch({ side }: { side: Side }) {
  const t = useText();
  const { real } = useApi();
  const { on, set } = useNotify(side);
  const can = ability();
  if (!real || can === 'no') return null;
  if (can === 'home') return <p className="hint">{t('push.home', { name: BRAND.name })}</p>;
  return (
    <>
      <Switch on={on} onChange={(wanted) => void set(real, wanted)} label={t('push.title')} hint={t(`push.${side}`)} />
      {isBlocked() ? <p className="hint">{t('push.blocked')}</p> : null}
    </>
  );
}

const LATER = 'sento.notify.later';
const hasTime = (side: Side): boolean => {
  try {
    return localStorage.getItem(`${LATER}.${side}`) === null;
  } catch {
    return false;
  }
};

/** Asked at the moment when it helps, and not again after "Not now". */
export function NotifyOffer({ side, children }: { side: Side; children: string }) {
  const t = useText();
  const { real } = useApi();
  const { on, busy, set } = useNotify(side);
  const [open, setOpen] = useState(() => ability() !== 'no' && !isOn(side) && !isBlocked() && hasTime(side));
  if (!real || !open || on) return null;
  const later = () => {
    setOpen(false);
    try {
      localStorage.setItem(`${LATER}.${side}`, '1');
    } catch { /* it comes back, which is no disaster */ }
  };
  return (
    <div className="notice-box notify"><Icon name="bell" size={22} />
      <p>{children} {ability() === 'home' ? t('push.home', { name: BRAND.name }) : null}</p>
      {ability() === 'yes' ? <Button kind="soft" busy={busy} onClick={() => void set(real, true)}>{t('push.yes')}</Button> : null}
      <Button kind="text" onClick={later}>{t('push.later')}</Button>
    </div>
  );
}
