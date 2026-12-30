import { useSyncExternalStore } from 'react';
import { BRAND } from '@sento/core';
import { install, onInstallChange, wayToInstall } from '../api/install.ts';
import { ability, type Side } from '../api/push.ts';
import { useText } from '../i18n/index.tsx';
import { Icon } from './Icon.tsx';
import { Button, useRun, useSay } from './kit.tsx';

/** Puts the app between the other apps on this phone or tablet. Not there when it is one already, or when this browser cannot do it. */
export function Install({ side }: { side: Side }) {
  const t = useText();
  const say = useSay();
  const way = useSyncExternalStore(onInstallChange, wayToInstall);
  const [busy, run] = useRun();
  if (!way) return null;
  return (
    <div className="notice-box install"><img src={side === 'venue' ? '/icon-venue.svg' : '/icon.svg'} width={52} height={52} alt="" />
      <div><b>{t('install.title', { name: BRAND.name })}</b><p>{t(`install.${side}`)}</p>
        {way === 'share' ? <p className="strong"><Icon name="share" size={19} /> {t('install.share')} {ability() === 'home' ? t('install.push') : null}</p> : null}</div>
      {way === 'button' ? <Button kind="soft" busy={busy} onClick={() => run(async () => {
        if (await install()) say(t('install.done', { name: BRAND.name }), 'good');
      })}>{t('install.yes')}</Button> : null}
    </div>
  );
}
