import { useEffect, useState, type ReactNode } from 'react';
import { toLocal } from '@sento/core';
import { useMarkets } from '../api/context.tsx';
import { useLost } from '../api/connection.ts';
import { useLanguage } from '../i18n/index.tsx';
import { Icon } from './Icon.tsx';

/** Says that nothing comes in, and how old the things on the screen are. A hiccup is not worth a word. */
export function Lost({ children }: { children?: ReactNode }) {
  const { t, f } = useLanguage();
  const at = useLost();
  const market = useMarkets().data?.[0];
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (at === null) return setSure(false);
    const timer = setTimeout(() => setSure(true), 1200);
    return () => clearTimeout(timer);
  }, [at]);
  const day = (instant: number) => toLocal(instant, market!.timeZone).date;
  return (
    <div className="lost" role="status">
      {sure && at !== null ? <>
        <Icon name="no_signal" size={20} />
        <p>{market ? t('lost.text', { time: day(at) === day(Date.now()) ? f.time(at, market) : f.parts(f.day(day(at), day(Date.now())), f.time(at, market)) }) : t('lost.short')}</p>
        {children}
      </> : null}
    </div>
  );
}
