import { useState } from 'react';
import { alcoholAccess, BRAND, DIETS, DRINKS, MOODS, TASTES, toLocal, type GuestProfile } from '@sento/core';
import { useAction, useApi, useSessionAction } from '../api/context.tsx';
import { settings } from '../api/settings.ts';
import { useText } from '../i18n/index.tsx';
import { useTitle } from '../ui/arrive.ts';
import { Button, Chip, Field, Sheet, useExplain, useRun, useSay } from '../ui/kit.tsx';
import { LegalLinks, useLinks } from '../ui/links.tsx';
import { Install } from '../ui/Install.tsx';
import { NotifySwitch } from '../ui/Notify.tsx';
import { ConfirmEmail, mayConfirm } from './ConfirmEmail.tsx';
import { toggled } from './Onboarding.tsx';
import { usePlan } from './plan.tsx';
import { MyTable, Tray } from './SetTable.tsx';

export function Profile({ profile }: { profile: GuestProfile }) {
  const api = useApi();
  const say = useSay();
  const t = useText();
  const links = useLinks();
  const { market } = usePlan();
  const [edit, setEdit] = useState<'tastes' | 'drinks' | 'email' | 'leave' | null>(null);
  const [draft, setDraft] = useState(profile);
  const save = useSessionAction((a, patch: Partial<GuestProfile>) => a.saveProfile(patch));
  const out = useAction((a, _: void) => a.signOut(), ['session']);
  const forget = useAction((a, _: void) => a.deleteAccount(), ['session']);
  const access = alcoholAccess(profile.birthDate, market, toLocal(api.now(), market.timeZone).date);
  const [busy, run] = useRun();
  useTitle(t('tabs.profile'));
  const explain = useExplain();
  const download = async () => {
    const url = URL.createObjectURL(await api.real!.exportData());
    Object.assign(document.createElement('a'), { href: url, download: `${BRAND.slug}-my-data.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const patch = (p: Partial<GuestProfile>) => save.mutate(p);
  const open = (what: 'tastes' | 'drinks') => (setDraft(profile), setEdit(what));
  const store = () => save.mutate({ tastes: draft.tastes, drinks: draft.drinks, moods: draft.moods, drinksAlcohol: draft.drinksAlcohol }, {
    onSuccess: () => (setEdit(null), say(t('profile.saved'), 'good')),
  });
  return (
    <div className="screen profile">
      <h1>{t('profile.title', { name: profile.name.split(' ')[0]! })}</h1>
      <MyTable tastes={profile.tastes} drinks={access === 'ok' ? profile.drinks : []} label={t('start.table_label', { n: profile.tastes.length })} />
      <div className="two-buttons"><Button kind="soft" icon="plate" onClick={() => open('tastes')}>{t('profile.tastes')}</Button>
        {access === 'ok' ? <Button kind="soft" icon="glass" onClick={() => open('drinks')}>{t('profile.drinks')}</Button> : null}</div>
      <h2>{t('start.diets')}</h2>
      <div className="chips">{DIETS.map((d) => <Chip key={d} on={profile.diets.includes(d)} onClick={() => patch({ diets: toggled(profile.diets, d) })}>{t(`diet.${d}`)}</Chip>)}</div>
      <h2>{t('profile.about')}</h2>
      {api.mode === 'live' && profile.birthDate ? <Field label={t('start.birth_label')} hint={[t('profile.birth_fixed'), settings.contact && t('profile.birth_wrong')].filter(Boolean).join(' ')}>{(id) => <input id={id} type="date" readOnly value={profile.birthDate!} />}</Field> : <Field label={t('start.birth_label')} hint={t('profile.birth_hint')}>{(id) => <input id={id} type="date" max={toLocal(api.now(), market.timeZone).date} value={profile.birthDate ?? ''} onChange={(e) => patch({ birthDate: e.target.value || null })} />}</Field>}
      <NotifySwitch side="guest" />
      {api.real ? <Install side="guest" /> : null}
      <h2>{t('profile.account')}</h2>
      <p className="hint">{profile.email}</p>
      {mayConfirm(api.real, profile) ? <div className="notice-box"><p>{t('email.unconfirmed')}</p><Button kind="soft" onClick={() => setEdit('email')}>{t('email.confirm')}</Button></div> : null}
      <div className="two-buttons"><Button kind="line" onClick={() => out.mutate()}>{t('profile.out')}</Button><Button kind="line" onClick={() => setEdit('leave')}>{t('profile.delete')}</Button></div>
      {api.real ? <Button kind="text" busy={busy} onClick={() => run(download)}>{t('profile.export')}</Button> : null}
      <LegalLinks />
      {links.venue ? <><h2>{t('profile.venue')}</h2><p className="hint">{t('profile.venue_text')}</p><a className="button line wide" href={links.venue}><span>{t('profile.venue_open')}</span></a></> : null}
      {links.tour ? <><h2>{t('profile.tour')}</h2><p className="hint">{t('profile.tour_text')}</p><a className="button line wide" href={links.tour}><span>{t('welcome.tour')}</span></a></> : null}

      {edit === 'tastes' || edit === 'drinks' ? (
        <Sheet tall title={t(edit === 'tastes' ? 'start.tastes' : 'start.drinks')} onClose={() => setEdit(null)} footer={<Button wide busy={save.isPending} onClick={store}>{t('kit.save')}</Button>}>
          {edit === 'tastes' ? <Tray art="dish" options={TASTES} chosen={draft.tastes} onToggle={(v) => setDraft({ ...draft, tastes: toggled(draft.tastes, v) })} name={(v) => t(`taste.${v}`)} /> : (
            <>
              <Tray art="glass" options={DRINKS} chosen={draft.drinks} onToggle={(v) => setDraft({ ...draft, drinksAlcohol: true, drinks: toggled(draft.drinks, v) })} name={(v) => t(`drink.${v}`)} />
              <h3>{t('start.moods')}</h3><div className="chips">{MOODS.map((m) => <Chip key={m} on={draft.moods.includes(m)} onClick={() => setDraft({ ...draft, moods: toggled(draft.moods, m) })}>{t(`mood.${m}`)}</Chip>)}</div>
            </>
          )}
        </Sheet>
      ) : null}
      {edit === 'email' && mayConfirm(api.real, profile) ? <Sheet title={t('email.title')} onClose={() => setEdit(null)}><ConfirmEmail real={api.real!} email={profile.email} /></Sheet> : null}
      {edit === 'leave' ? <Sheet title={t('profile.delete')} onClose={() => setEdit(null)} footer={<><Button kind="line" onClick={() => setEdit(null)}>{t('kit.cancel')}</Button><Button kind="danger" busy={forget.isPending} onClick={() => forget.mutate()}>{t('profile.delete')}</Button></>}><p>{t('profile.delete_text')}</p>{forget.error ? <p className="error" role="alert">{explain(forget.error)}</p> : null}</Sheet> : null}
    </div>
  );
}
