import type { ServiceHours } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';

/** "Dinner 18:00 to 22:00, last table 18:30" */
export function useHoursText(): (services: readonly ServiceHours[]) => string {
  const t = useText();
  const f = useFormats();
  const clock = (time: string) => f.time(Date.parse(`2026-01-01T${time}:00Z`), { timeZone: 'UTC' });
  return (services) => services.filter((s) => s.enabled).map((s) => t('special.meal', { meal: t(`service.${s.key}`), from: clock(s.opens), to: clock(s.closes), last: clock(s.lastSeating) })).join('. ');
}
