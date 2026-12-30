import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SavedPlace } from '@sento/core';
import { useApi, useSession } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { IconButton, Switch, useRun } from '../ui/kit.tsx';

// Places that somebody wants to find again. Saving one also means hearing about its new offers and
// events, so the page says that, with a switch right there.

const KEY = ['saved'];
export const useSaved = (): readonly SavedPlace[] | undefined => {
  const api = useApi();
  const known = Boolean(useSession().data);
  return useQuery({ queryKey: KEY, queryFn: () => api.saved(), enabled: known }).data;
};

/** Shows at once what was pressed, and takes it back when it could not be kept. Null lets the place go. */
function useSave(id: string): (news: boolean | null) => void {
  const api = useApi();
  const queries = useQueryClient();
  const [, run] = useRun();
  return (news) => {
    const before = queries.getQueryData<SavedPlace[]>(KEY) ?? [];
    const known = before.some((p) => p.venueId === id);
    queries.setQueryData<SavedPlace[]>(KEY, news === null ? before.filter((p) => p.venueId !== id) : known ? before.map((p) => (p.venueId === id ? { ...p, news } : p)) : [{ venueId: id, news }, ...before]);
    void run(() => (news === null ? api.dropPlace(id) : api.savePlace(id, news))).then((done) => {
      if (!done) queries.setQueryData(KEY, before);
      else if (news === null || !known) void queries.invalidateQueries({ queryKey: ['discover'] });
    });
  };
}

export function SaveButton({ id, name }: { id: string; name: string }) {
  const t = useText();
  const known = Boolean(useSession().data);
  const saved = useSaved();
  const save = useSave(id);
  const on = saved?.some((p) => p.venueId === id) ?? false;
  if (!known) return null;
  return <span className="save"><IconButton icon="bookmark" label={t('saved.save', { name })} fill={on} aria-pressed={on} disabled={!saved} onClick={() => save(on ? null : true)} /></span>;
}

/** Only for somebody who saved this place. */
export function NewsSwitch({ id }: { id: string }) {
  const t = useText();
  const place = useSaved()?.find((p) => p.venueId === id);
  const save = useSave(id);
  return place ? <div className="news-switch"><Switch on={place.news} onChange={save} label={t('saved.news')} hint={t('saved.news_hint')} /></div> : null;
}
