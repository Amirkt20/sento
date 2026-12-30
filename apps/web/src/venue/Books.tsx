import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { statementFile, toLocal, type Market, type RealWorld, type Venue } from '@sento/core';
import { useApi } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Button, Failed, Field, Loading } from '../ui/kit.tsx';

const HEAD = ['day', 'time', 'code', 'table', 'people', 'what', 'bill', 'deposit', 'at_table', 'fee', 'yours', 'paid'] as const;

/** For the books: what the deposits of one month came to, and a file for whoever does the accounts. */
export function Books({ venue, market, real }: { venue: Venue; market: Market; real: RealWorld }) {
  const t = useText();
  const f = useFormats();
  const [year, now] = toLocal(useApi().now(), market.timeZone).date.split('-').map(Number) as [number, number];
  const months = Array.from({ length: 13 }, (_, back) => new Date(Date.UTC(year, now - 1 - back, 1)).toISOString().slice(0, 7));
  const [month, setMonth] = useState(months[0]!);
  const statement = useQuery({ queryKey: ['statement', venue.id, month], queryFn: () => real.statement(venue.id, month) });
  const lines = statement.data?.lines ?? [];
  const save = () => {
    const text = statementFile(statement.data!, market, { head: HEAD.map((x) => t(`books.${x}`)), why: { bill: t('books.why_bill'), missed: t('books.why_missed'), late: t('books.why_late') } });
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `${venue.name} ${month}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section><h3>{t('books.title')}</h3><p className="hint">{t('books.text')}</p>
      <Field label={t('books.month')}>{(id) => <select id={id} value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{f.longMonth(m)}</option>)}</select>}</Field>
      {statement.isPending ? <Loading /> : statement.isLoadingError ? <Failed again={statement.refetch} /> : lines.length ? (
        <><p role="status"><b>{f.money(lines.reduce((sum, l) => sum + l.deposit - l.fee, 0), statement.data!.currency)}</b> {t('books.sum', { n: lines.length })}</p>
          <div><Button kind="line" icon="list" onClick={save}>{t('books.save')}</Button></div></>
      ) : <p className="hint" role="status">{t('books.none')}</p>}
    </section>
  );
}
