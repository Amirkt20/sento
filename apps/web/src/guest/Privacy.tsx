import { useState } from 'react';
import { settings } from '../api/settings.ts';
import { useText } from '../i18n/index.tsx';
import { Button, Sheet } from '../ui/kit.tsx';

/** What is kept, why, and how to get it out again: short enough to be read. */
export function PrivacyLink() {
  const t = useText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-link" onClick={() => setOpen(true)}>{t('profile.privacy')}</button>
      {open ? (
        <Sheet title={t('privacy.title')} onClose={() => setOpen(false)} footer={<Button wide onClick={() => setOpen(false)}>{t('privacy.close')}</Button>}>
          <p>{t('privacy.what')}</p><p>{t('privacy.why')}</p><p>{t('privacy.how')}</p>{settings.addresses ? <p>{t('privacy.map')}</p> : null}
        </Sheet>
      ) : null}
    </>
  );
}
