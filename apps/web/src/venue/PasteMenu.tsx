import { useMemo, useState } from 'react';
import { currencyDigits, readMenu, type Market, type MenuSection } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import { Button, Field, Sheet } from '../ui/kit.tsx';

/** Longer than any menu. The reader has to stay quick while somebody types. */
const MOST = 40_000;

/** Nobody types forty dishes twice: the owner pastes the text of their menu and sees at once how we read it. */
export function PasteMenu({ market, newId, onDone, onClose }: { market: Market; newId: () => string; onDone: (sections: MenuSection[]) => void; onClose: () => void }) {
  const t = useText();
  const f = useFormats();
  const [text, setText] = useState('');
  const { sections, guessed } = useMemo(() => readMenu(text, { newId, unit: 10 ** currencyDigits(market.currency), other: t('menu.title') }), [text, market.currency]);
  const dishes = sections.flatMap((s) => s.items);
  const drinks = dishes.filter((i) => guessed.includes(i.id));
  return (
    <Sheet title={t('menu.paste')} onClose={onClose} footer={<><Button kind="line" onClick={onClose}>{t('kit.cancel')}</Button><Button disabled={!dishes.length} onClick={() => onDone(sections)}>{t('menu.paste_use')}</Button></>}>
      <Field label={t('menu.paste_text')} hint={t('menu.paste_hint')}>{(id) => <textarea id={id} rows={9} maxLength={MOST} dir="auto" value={text} placeholder={t('menu.paste_example')} onChange={(e) => setText(e.target.value)} />}</Field>
      <div aria-live="polite">{text.trim() ? <p className="strong">{dishes.length ? t('menu.paste_found', { n: dishes.length, sections: f.list(sections.map((s) => s.title)) }) : t('menu.paste_nothing')}</p> : null}</div>
      {drinks.length ? <p className="notice-box">{t('menu.paste_guessed', { drinks: f.list(drinks.slice(0, 12).map((i) => `${i.name} ${t('menu.abv', { n: f.number(i.abv!) })}`)) })}</p> : null}
      {dishes.length ? (
        <div className="menu pasted">{sections.map((s) => (
          <section key={s.id}><h3 dir="auto">{s.title}</h3>
            <ul>{s.items.map((i) => <li key={i.id}><span dir="auto"><span className="before-tag">{i.name}</span>{i.diets.map((d) => <span key={d}>{' '}<small className="diet">{t(`diet.${d}`)}</small></span>)}{i.note ? <small className="dish-note">{i.note}</small> : null}</span><b>{f.money(i.price, market.currency)}</b></li>)}</ul></section>
        ))}</div>
      ) : null}
    </Sheet>
  );
}
