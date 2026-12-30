import { tidyContact } from './contact.ts';
import { SentoError, type NewVenue } from './contracts.ts';
import { checkFloors, tidyJoined } from './floor.ts';
import { fromMajor } from './money.ts';
import { canJoin, isRegistration } from './rules.ts';
import type { Market, DepositPolicy, ServiceHours, Venue, VenueKind } from './types.ts';

/** Enough to show the room and the kitchen; more only slows the page down. */
export const PHOTO_LIMIT = 12;

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** Where a new venue starts. The owner changes all of it in the settings. */
const startingHours = (kind: VenueKind): ServiceHours[] => (kind === 'bar'
  ? [{ key: 'late', enabled: true, opens: '17:00', closes: '01:00', lastSeating: '23:00', turnMinutes: 120, days: EVERY_DAY }]
  : [
    { key: 'breakfast', enabled: false, opens: '08:00', closes: '11:30', lastSeating: '10:30', turnMinutes: 60, days: EVERY_DAY },
    { key: 'lunch', enabled: true, opens: '12:00', closes: '15:30', lastSeating: '14:00', turnMinutes: 90, days: EVERY_DAY },
    { key: 'dinner', enabled: true, opens: '17:30', closes: '23:30', lastSeating: '21:30', turnMinutes: 120, days: EVERY_DAY },
  ]);

const startingDeposit = (currency: string): DepositPolicy => (
  { mode: 'per_guest', amount: fromMajor(10, currency), graceMinutes: 15, freeCancelHours: 24, refundIfRebooked: true });

/** A venue as it is on its first day: a name, a place and a floor plan, and no menu yet. */
export function openVenue(id: string, input: NewVenue, market: Market): Venue {
  if (!canJoin(input)) throw new SentoError('not_table_service', 'Sento is for places with table service');
  if (!isRegistration(input.registration, market.country)) throw new SentoError('invalid', 'That is not a company number', { field: 'registration' });
  const floors = input.floors.map(tidyJoined);
  const issues = checkFloors(floors);
  if (issues.length) throw new SentoError('floor_invalid', 'Fix the plan first', { issues });
  const bar = input.kind === 'bar';
  return {
    id, marketId: market.id, kind: input.kind, name: input.name, area: input.area, town: input.town, about: '', location: input.location,
    contact: tidyContact(input.contact, market.country), registration: input.registration.replace(/\s/g, ''),
    tastes: input.tastes, drinks: input.drinks, moods: input.moods, diets: [], features: [],
    averagePerGuest: fromMajor(30, market.currency), tier: 'casual', ratingSum: 0, ratingCount: 0,
    minAge: 0, servesAlcohol: true,
    services: startingHours(input.kind), deposit: startingDeposit(market.currency),
    look: { surface: bar ? 'walnut' : 'oak', plates: input.tastes.slice(0, 1), glasses: input.drinks.slice(0, 2) },
    floors, menu: [], offers: [], photos: [],
  };
}
