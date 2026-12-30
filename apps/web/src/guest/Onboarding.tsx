import { useRef, useState } from 'react';
import { ACCOUNT_MIN_AGE, ageOn, alcoholAccess, DIETS, DRINKS, MOODS, TASTES, toLocal, type GuestProfile, type Market } from '@sento/core';
import { useApi, useSessionAction } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { useArrive } from '../ui/arrive.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Field, useExplain } from '../ui/kit.tsx';
import { SpotPicker, type Spot } from './Places.tsx';
import { MyTable, Tray } from './SetTable.tsx';

export const toggled = <T,>(list: readonly T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

type Step = 'place' | 'birth' | 'tastes' | 'drinks' | 'diets';

/** `from` is where they said they are while they looked around, so we do not ask again. */
export function Onboarding({ profile, market, from, onMode }: { profile: GuestProfile; market: Market; from: Spot | null; onMode: (night: boolean) => void }) {
  const api = useApi();
  const t = useText();
  const explain = useExplain();
  const known = from && !profile.homeLabel;
  const [draft, setDraft] = useState(known ? { ...profile, home: from.at, homeLabel: from.label } : profile);
  const [step, setStepState] = useState<Step>(known ? 'birth' : 'place');
  const save = useSessionAction((a, patch: Partial<GuestProfile>) => a.saveProfile(patch));
  const today = toLocal(api.now(), market.timeZone).date;
  const body = useRef<HTMLDivElement>(null);
  useArrive(body, step);
  const access = alcoholAccess(draft.birthDate, market, today);
  const steps: Step[] = access === 'ok' ? ['place', 'birth', 'tastes', 'drinks', 'diets'] : ['place', 'birth', 'tastes', 'diets'];
  const index = steps.indexOf(step);
  const set = (patch: Partial<GuestProfile>) => setDraft((d) => ({ ...d, ...patch }));
  const setStep = (s: Step) => {
    setStepState(s);
    onMode(s === 'drinks');
  };
  const age = draft.birthDate ? ageOn(draft.birthDate, today) : null;
  const tooYoung = age !== null && age < ACCOUNT_MIN_AGE;
  const wrongDate = age !== null && (age < 0 || age > 120);
  const next = () => {
    if (index < steps.length - 1) return setStep(steps[index + 1]!);
    onMode(false);
    save.mutate({ ...draft, drinks: access === 'ok' ? draft.drinks : [], moods: access === 'ok' ? draft.moods : [], onboarded: true });
  };
  // A new account has no starting point yet.
  const ready = step === 'place' ? draft.homeLabel !== '' : step === 'birth' ? age !== null && !tooYoung && !wrongDate : step === 'tastes' ? draft.tastes.length > 0 : true;

  return (
    <main className="onboarding" data-step={step}>
      <header>
        <button type="button" className="icon-button" aria-label={t('kit.back')} style={{ visibility: index > 0 ? 'visible' : 'hidden' }} onClick={() => setStep(steps[index - 1]!)}>
          <Icon name="back" />
        </button>
        <progress value={index + 1} max={steps.length} aria-label={t('start.progress')} />
        <span style={{ width: 44 }} />
      </header>
      <div className="onboarding-body" ref={body} tabIndex={-1}>
        {step === 'place' ? (
          <><h1>{t('start.place')}</h1><p>{t('start.place_text')}</p><SpotPicker label={t('start.place')} value={draft.homeLabel ? { at: draft.home, label: draft.homeLabel } : null} onChange={(p) => set({ home: p.at, homeLabel: p.label })} /></>
        ) : step === 'birth' ? (
          <>
            <h1>{t('start.birth')}</h1><p>{t('start.birth_text')}</p>
            <Field label={t('start.birth_label')} error={tooYoung && !wrongDate ? t('start.too_young', { age: ACCOUNT_MIN_AGE }) : wrongDate ? t('start.wrong_date') : null}>
              {(id) => <input id={id} type="date" min="1905-01-01" max={today} autoComplete="bday" value={draft.birthDate ?? ''} onChange={(e) => set({ birthDate: e.target.value || null })} />}
            </Field>
            {age !== null && !tooYoung && !wrongDate ? <p className="hint">{access === 'ok' ? t('start.adult', { market: market.name }) : access === 'not_sold' ? t('start.not_sold') : t('start.minor')}</p> : null}
          </>
        ) : step === 'tastes' ? (
          <>
            <h1>{t('start.tastes')}</h1><p>{t('start.tastes_text')}</p>
            <MyTable tastes={draft.tastes} label={t('start.table_label', { n: draft.tastes.length })} />
            <Tray art="dish" options={TASTES} chosen={draft.tastes} onToggle={(v) => set({ tastes: toggled(draft.tastes, v) })} name={(v) => t(`taste.${v}`)} />
          </>
        ) : step === 'drinks' ? (
          <>
            <h1>{t('start.drinks')}</h1><p>{t('start.drinks_text')}</p>
            <div className="chips">
              <Chip on={draft.drinksAlcohol !== false} onClick={() => set({ drinksAlcohol: true })}>{t('start.i_drink')}</Chip>
              <Chip on={draft.drinksAlcohol === false} icon="leaf" onClick={() => set({ drinksAlcohol: false, drinks: ['zero'] })}>{t('start.no_alcohol')}</Chip>
            </div>
            {draft.drinksAlcohol === false ? null : <Tray art="glass" options={DRINKS} chosen={draft.drinks} onToggle={(v) => set({ drinks: toggled(draft.drinks, v) })} name={(v) => t(`drink.${v}`)} />}
            <h2>{t('start.moods')}</h2>
            <div className="chips">{MOODS.map((m) => <Chip key={m} on={draft.moods.includes(m)} onClick={() => set({ moods: toggled(draft.moods, m) })}>{t(`mood.${m}`)}</Chip>)}</div>
          </>
        ) : (
          <>
            <h1>{t('start.diets')}</h1><p>{t('start.diets_text')}</p>
            <div className="chips big">{DIETS.map((d) => <Chip key={d} on={draft.diets.includes(d)} onClick={() => set({ diets: toggled(draft.diets, d) })}>{t(`diet.${d}`)}</Chip>)}</div>
            <MyTable tastes={draft.tastes} drinks={access === 'ok' ? draft.drinks : []} label={t('start.table_label', { n: draft.tastes.length })} className="small" />
          </>
        )}
        {save.error ? <p className="error" role="alert">{explain(save.error)}</p> : null}
      </div>
      <footer><Button wide disabled={!ready} busy={save.isPending} onClick={next}>{index === steps.length - 1 ? t('start.finish') : t('start.next')}</Button></footer>
    </main>
  );
}
