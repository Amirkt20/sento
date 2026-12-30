import { gridDisk, latLngToCell } from 'h3-js';
import {
  asCrowFlies, asOneTable, mayList, openings, placesOf, SentoError, toListed, toLocal,
  type AlcoholAccess, type Arrival, type BookableTable, type Claim, type ClaimState, type DiscoverQuery, type Floor, type FloorDay, type FloorFixture, type FloorTable, type JoinedTables,
  type LatLng, type ListedVenue, type Market, type Nearby, type Opening, type TownCount, type Venue, type VenueKind, type VenueState, type Viewer,
} from '@sento/core';
import type { Cache } from './cache.ts';
import type { Databases, Db } from './db.ts';

/** About 5 km² each. */
const RESOLUTION = 7;
/** Every ring of hexagons reaches at least this much further, in metres. */
const HEX_STEP = 1900;
/** Along the road, in metres. Up to here the list reads whole hexagons from memory. */
const BIKE_RIDE = 10_000;
/** Beyond it, this many of the nearest places that can fit. */
const FAR_LIMIT = 400;
export const hexOf = (at: LatLng): string => latLngToCell(at.lat, at.lng, RESOLUTION);
/** A place on a Mercator map, the way Postgres writes a point. Over a few hundred kilometres the nearest on that map is the nearest on earth. */
export const spotOf = ({ lat, lng }: LatLng): string => `(${lng},${(Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI})`;
const some = (list: readonly string[] | undefined) => (list?.length ? list : null);

type Doc = Omit<Venue, 'floors' | 'ratingSum' | 'ratingCount'>;
type Layout = Pick<FloorTable, 'shape' | 'x' | 'y' | 'w' | 'h' | 'rot' | 'features' | 'depositOverride'>;

interface Listed {
  venue: ListedVenue;
  tables: BookableTable[];
}
type Taken = Pick<Claim, 'tableId' | 'from' | 'to'>;
const short = ({ tableId, from, to }: Claim): Taken => ({ tableId, from, to });
/** What counting the free tables of one evening takes. */
interface Evening {
  claims: readonly Taken[];
  arrivals?: readonly Arrival[];
}

interface VenueRow {
  id: string;
  doc: Doc;
  rating_sum: number;
  rating_count: number;
}

export class Venues {
  private readonly open = new Map<string, { until: number; list: Opening[] }>();

  constructor(private readonly dbs: Databases, private readonly cache: Cache, private readonly now: () => number) {}

  /** Put whole venues back together from their rows, three queries however many there are. */
  private async assemble(db: Db, rows: VenueRow[]): Promise<Venue[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const floors = await db.query<{ id: string; venue_id: string; name: string; outdoor: boolean; north: number | null; width: number; height: number; fixtures: FloorFixture[] }>(
      'SELECT id, venue_id, name, outdoor, north, width, height, fixtures FROM floors WHERE venue_id = ANY($1) ORDER BY sort', [ids]);
    const tables = await db.query<{ id: string; floor_id: string; label: string; seats: number; min_party: number; bookable: boolean; layout: Layout; parts: string[] | null }>(
      'SELECT id, floor_id, label, seats, min_party, bookable, layout, parts FROM tables WHERE venue_id = ANY($1) AND removed_at IS NULL ORDER BY id', [ids]);
    const byFloor = new Map<string, { tables: FloorTable[]; joined: JoinedTables[] }>(floors.rows.map((f) => [f.id, { tables: [], joined: [] }]));
    for (const t of tables.rows) {
      const on = byFloor.get(t.floor_id)!;
      if (t.parts) on.joined.push({ id: t.id, tables: t.parts, seats: t.seats, minParty: t.min_party });
      else on.tables.push({ id: t.id, label: t.label, seats: t.seats, minParty: t.min_party, bookable: t.bookable, ...t.layout });
    }
    const byVenue = new Map<string, Floor[]>();
    for (const f of floors.rows) {
      const list = byVenue.get(f.venue_id) ?? [];
      const { tables: alone, joined } = byFloor.get(f.id)!;
      list.push({ id: f.id, name: f.name, outdoor: f.outdoor, ...(f.north === null ? {} : { north: f.north }), width: f.width, height: f.height, fixtures: f.fixtures, tables: alone, ...(joined.length ? { joined } : {}) });
      byVenue.set(f.venue_id, list);
    }
    return rows.map((r) => ({ ...r.doc, ratingSum: r.rating_sum, ratingCount: r.rating_count, floors: byVenue.get(r.id) ?? [] }));
  }

  private stored(id: string): Promise<{ venue: Venue; state: VenueState } | null> {
    return this.cache.get(`venue:${id}`, { shared: 60, local: 60 }, async () => {
      const db = this.dbs.aside(id);
      const { rows } = await db.query<VenueRow & { state: VenueState }>('SELECT id, doc, rating_sum, rating_count, state FROM venues WHERE id = $1', [id]);
      const [venue] = await this.assemble(db, rows);
      return venue ? { venue, state: rows[0]!.state } : null;
    });
  }

  async get(id: string): Promise<Venue> {
    const found = await this.stored(id);
    if (!found) throw new SentoError('not_found', 'No such venue');
    return found.venue;
  }

  /** A place that nobody has checked yet is only there for the people who run it, so they can set it up and try a booking. */
  async forGuest(id: string, userId: string | null): Promise<Venue> {
    const found = await this.stored(id);
    const own = async () => userId !== null && ((await this.dbs.forId(id).query('SELECT 1 FROM venue_members WHERE venue_id = $1 AND user_id = $2', [id, userId])).rowCount ?? 0) > 0;
    if (!found || (found.state !== 'open' && !await own())) throw new SentoError('not_found', 'No such venue');
    return found.venue;
  }

  /** Straight from the database, for decisions that change something. */
  async fresh(db: Db, id: string): Promise<Venue> {
    const { rows } = await db.query<VenueRow>('SELECT id, doc, rating_sum, rating_count FROM venues WHERE id = $1', [id]);
    const [venue] = await this.assemble(db, rows);
    if (!venue) throw new SentoError('not_found', 'No such venue');
    return venue;
  }

  /**
   * What the list needs, near by or far away. Nearly everybody finds enough
   * within a bike ride. Nothing there depends on who is asking, so everybody in
   * the same part of town shares the same few copies: the load on Postgres
   * follows the number of neighbourhoods people look at, not the number of
   * people. Openings may be a few seconds old here. Taking a table always asks
   * Postgres.
   */
  around(market: Market, query: DiscoverQuery, access: AlcoholAccess, now: number): (within: number | null) => Promise<Nearby> {
    let far: Promise<Nearby> | null = null;
    return (within) => (within !== null && within <= BIKE_RIDE
      ? this.near(market, query, asCrowFlies(within), now)
      : (far ??= this.far(market, query, access, now)));
  }

  private async near(market: Market, query: DiscoverQuery, metres: number, now: number): Promise<Nearby> {
    const cells = await this.listed(market.region, gridDisk(hexOf(query.near), Math.ceil(metres / HEX_STEP) + 1));
    const here = new Map([...cells].map(([hex, all]) => [hex, all.filter((l) => l.venue.marketId === market.id)] as const).filter(([, all]) => all.length > 0));
    const taken = await this.cache.many([...here.keys()].map((hex) => `evening:${hex}:${query.date}`), { shared: 2, local: 2, grace: 3 }, async (missing) => {
      const hexes = missing.map((key) => key.split(':')[1]!);
      const claims = await this.claims(this.dbs.region(market.region), hexes.flatMap((hex) => here.get(hex)!.map((l) => l.venue.id)), query.date, this.now());
      return new Map(missing.map((key, i): [string, Record<string, Evening>] => [key, Object.fromEntries(here.get(hexes[i]!)!.map((l) => {
        const { claims: all, arrivals } = claims.get(l.venue.id)!;
        return [l.venue.id, { claims: all.map(short), ...(l.venue.pace ? { arrivals } : {}) }];
      }))]));
    });
    const all = new Map([...here.values()].flat().map((l) => [l.venue.id, l]));
    return {
      venues: [...all.values()].map((l) => l.venue),
      openings: (id) => this.openings(all.get(id)!, taken.get(`evening:${hexOf(all.get(id)!.venue.location)}:${query.date}`)?.[id] ?? { claims: [] }, market, query, now),
    };
  }

  /** Further than that a thousand cells would have to be read. Ask Postgres for the nearest places that can fit instead, however far they are. */
  private async far(market: Market, query: DiscoverQuery, access: AlcoholAccess, now: number): Promise<Nearby> {
    const name = query.name?.trim();
    const { rows } = await this.dbs.region(market.region).query<{ id: string; hex: string }>(
      `SELECT id, hex FROM venues
        WHERE state = 'open' AND market_id = $1 AND kind = $2
          AND ($4::text[] IS NULL OR doc->'tastes' ?| $4) AND ($5::text[] IS NULL OR doc->'drinks' ?| $5) AND ($6::text[] IS NULL OR doc->'moods' ?| $6)
          AND ($7::text[] IS NULL OR doc->'diets' ?& $7) AND ($8::text[] IS NULL OR doc->'features' ?& $8)
          AND ($9::int IS NULL OR (doc->>'averagePerGuest')::int <= $9)
          AND ($10::text IS NULL OR name ILIKE $10 OR doc->>'area' ILIKE $10 OR doc->>'town' ILIKE $10)
          AND ($11 = false OR doc->'servesAlcohol' = 'false') AND ($12 = false OR doc->'offers' <> '[]')
        ORDER BY spot <-> $3::point LIMIT ${FAR_LIMIT}`,
      [
        market.id, query.kind, spotOf(query.near), some(query.tastes), some(query.drinks), some(query.moods), some(query.diets),
        some([...query.features ?? [], ...(query.sunny ? ['terrace' as const] : [])]), query.maxPrice ?? null, name ? `%${name.replace(/[%_\\]/g, '\\$&')}%` : null,
        query.kind === 'bar' && access !== 'ok', query.offersOnly ?? false,
      ]);
    return this.gather(rows, market, query, now);
  }

  /** The places that somebody saved, however far apart. */
  async these(ids: readonly string[], market: Market, query: DiscoverQuery, now: number): Promise<Nearby> {
    const { rows } = await this.dbs.region(market.region).query<{ id: string; hex: string }>(`SELECT id, hex FROM venues WHERE state = 'open' AND id = ANY($1)`, [ids]);
    return this.gather(rows, market, query, now);
  }

  private async gather(rows: readonly { id: string; hex: string }[], market: Market, query: DiscoverQuery, now: number): Promise<Nearby> {
    const wanted = new Set(rows.map((r) => r.id));
    const cells = await this.listed(market.region, [...new Set(rows.map((r) => r.hex))]);
    const all = new Map([...cells.values()].flat().filter((l) => wanted.has(l.venue.id)).map((l) => [l.venue.id, l]));
    const claims = await this.claims(this.dbs.region(market.region), [...all.keys()], query.date, now);
    return { venues: [...all.values()].map((l) => l.venue), openings: (id) => this.openings(all.get(id)!, claims.get(id)!, market, query, now) };
  }

  /** Worked out for a venue only when somebody's list gets as far as asking, and then for everybody who asks in the next two seconds. */
  private openings({ venue, tables }: Listed, { claims, arrivals }: Evening, market: Market, { date, party }: DiscoverQuery, now: number): Opening[] {
    const key = `${venue.id}:${date}:${party}`;
    const kept = this.open.get(key);
    if (kept && kept.until > Date.now()) return kept.list;
    const list = openings({ services: venue.services, special: venue.special, closed: venue.closed, pace: venue.pace, notice: venue.notice, tables, claims, arrivals, timeZone: market.timeZone, date, party, now });
    if (this.open.size > 50_000) this.open.clear();
    this.open.set(key, { until: Date.now() + 2000, list });
    return list;
  }

  /** The venues in each of these hexagons, without the heavy parts. */
  private async listed(region: string, hexes: readonly string[]): Promise<Map<string, Listed[]>> {
    const cells = await this.cache.many(hexes.map((hex) => `hex:${hex}`), { shared: 300, local: 300, grace: 60 }, async (missing) => {
      const db = this.dbs.region(region);
      const { rows } = await db.query<VenueRow>(`SELECT id, doc, rating_sum, rating_count FROM venues WHERE state = 'open' AND hex = ANY($1)`, [missing.map((key) => key.slice(4))]);
      const out = new Map<string, Listed[]>(missing.map((key) => [key, []]));
      for (const venue of await this.assemble(db, rows)) {
        out.get(`hex:${hexOf(venue.location)}`)!.push({ venue: toListed(venue), tables: placesOf(venue.floors).map(({ id, seats, minParty, bookable, parts }) => ({ id, seats, minParty, bookable, ...(parts ? { parts } : {}) })) });
      }
      return out;
    });
    return new Map([...cells].map(([key, list]) => [key.slice(4), list]));
  }

  /** How many places each town has, for the map of the whole country. */
  async overview(market: Market, kind: VenueKind, viewer: Viewer): Promise<TownCount[]> {
    const groups = await this.cache.get(`overview:${market.id}:${kind}`, { shared: 300, local: 300, grace: 300 }, async () => {
      const { rows } = await this.dbs.region(market.region).query<Omit<TownCount, 'at'> & LatLng & { minAge: number; servesAlcohol: boolean }>(
        `SELECT doc->>'town' AS town, (doc->>'minAge')::int AS "minAge", (doc->>'servesAlcohol')::boolean AS "servesAlcohol", count(*)::int AS places,
                avg((doc->'location'->>'lat')::float8) AS lat, avg((doc->'location'->>'lng')::float8) AS lng
           FROM venues WHERE state = 'open' AND market_id = $1 AND kind = $2 GROUP BY 1, 2, 3`, [market.id, kind]);
      return rows;
    });
    const towns = new Map<string, TownCount>();
    for (const g of groups) {
      if (!mayList({ kind, minAge: g.minAge, servesAlcohol: g.servesAlcohol }, market, viewer, toLocal(this.now(), market.timeZone).date)) continue;
      const t = towns.get(g.town);
      const places = (t?.places ?? 0) + g.places;
      const mix = (a: number | undefined, b: number) => (a === undefined ? b : (a * t!.places + b * g.places) / places);
      towns.set(g.town, { town: g.town, places, at: { lat: mix(t?.at.lat, g.lat), lng: mix(t?.at.lng, g.lng) } });
    }
    return [...towns.values()].sort((a, b) => b.places - a.places);
  }

  /** Every real place that guests can see, for search engines. One file may hold fifty thousand. */
  real(): Promise<{ id: string; changed: string }[]> {
    return this.cache.get('real', { shared: 3600, local: 600, grace: 3600 }, async () => {
      const parts = await this.dbs.reachable([...this.dbs.regions.keys()], (db) => db.query<{ id: string; changed: string }>(
        `SELECT id, to_char(updated_at, 'YYYY-MM-DD') AS changed FROM venues WHERE state = 'open' AND NOT doc @> '{"sample": true}' ORDER BY id LIMIT 50000`));
      return parts.flatMap((p) => p.rows).slice(0, 50_000);
    });
  }

  /** A new rating shows on the venue's page at once. The list catches up within minutes, which is soon enough for a tenth of a star. */
  async rated(id: string): Promise<void> {
    await this.cache.drop(`venue:${id}`);
  }

  /** Call after the change is committed. The map's counts per town may stay a few minutes behind. */
  async forget(venue: Pick<Venue, 'id' | 'location'>): Promise<void> {
    const keys = [`venue:${venue.id}`, `hex:${hexOf(venue.location)}`];
    await this.cache.drop(...keys);
    // A reader that loaded the old version just before the commit may store it just after the drop.
    setTimeout(() => void this.cache.drop(...keys), 1000).unref();
  }

  /** Who has which table on one evening, and how many come when, at several venues at once. Carries no names. */
  async claims(db: Db, venueIds: readonly string[], date: string, now: number): Promise<Map<string, { claims: Claim[]; arrivals: Arrival[] }>> {
    const { rows } = await db.query<{ venue_id: string; tables: string[]; from_at: Date; to_at: Date; status: string; source: string; starts_at: Date; party: number }>(
      `SELECT venue_id, COALESCE(parts, ARRAY[table_id]) AS tables, lower(during) AS from_at, upper(during) AS to_at, status, source, starts_at, party
         FROM reservations
        WHERE venue_id = ANY($1) AND business_date = $2
          AND (status IN ('confirmed', 'seated') OR (status = 'held' AND hold_expires_at > $3))`,
      [venueIds, date, new Date(now)],
    );
    const out = new Map(venueIds.map((id): [string, { claims: Claim[]; arrivals: Arrival[] }] => [id, { claims: [], arrivals: [] }]));
    for (const r of rows) {
      const state: ClaimState = r.source === 'block' ? 'blocked' : r.status === 'held' ? 'held' : r.status === 'seated' ? 'seated' : 'booked';
      const { claims, arrivals } = out.get(r.venue_id)!;
      claims.push(...r.tables.map((tableId) => ({ tableId, from: r.from_at.getTime(), to: r.to_at.getTime(), state })));
      if (r.source !== 'block') arrivals.push({ at: r.starts_at.getTime(), guests: r.party });
    }
    return out;
  }

  /**
   * One evening at one venue, for the plan guests choose from. When a popular
   * place opens its bookings, thousands of phones ask for this at once, and
   * again after every change; they share one query per change.
   */
  async floorDay(id: string, date: string): Promise<FloorDay> {
    const pool = this.dbs.forId(id);
    const load = async (): Promise<FloorDay> => {
      const venue = await this.fresh(pool, id);
      const { claims, arrivals } = (await this.claims(pool, [id], date, this.now())).get(id)!;
      return { venueId: id, date, floors: venue.floors, claims, ...(venue.pace ? { arrivals } : {}) };
    };
    const version = await this.cache.version(`floor:${id}`);
    return version === null ? load() : this.cache.get(`floor:${id}:${date}:${version}`, { shared: 20, local: 20 }, load);
  }

  async insert(db: Db, venue: Venue, ownerId: string | null, { state = 'open', registration = null }: { state?: VenueState; registration?: string | null } = {}): Promise<void> {
    const { floors, ratingSum, ratingCount, ...doc } = venue;
    await db.query(
      `INSERT INTO venues (id, market_id, kind, name, hex, spot, doc, rating_sum, rating_count, state, registration) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [venue.id, venue.marketId, venue.kind, venue.name, hexOf(venue.location), spotOf(venue.location), doc, ratingSum, ratingCount, state, registration],
    );
    if (ownerId) await db.query(`INSERT INTO venue_members (venue_id, user_id, role) VALUES ($1, $2, 'owner')`, [venue.id, ownerId]);
    await this.writeFloors(db, venue.id, floors);
  }

  /** Replaces the plan. Tables keep their row, so bookings stay attached when a table moves or is renamed. */
  async writeFloors(db: Db, venueId: string, floors: readonly Floor[]): Promise<void> {
    for (const [sort, f] of floors.entries()) {
      await db.query(
        `INSERT INTO floors (id, venue_id, sort, name, outdoor, width, height, fixtures, north) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET sort = $3, name = $4, outdoor = $5, width = $6, height = $7, fixtures = $8, north = $9 WHERE floors.venue_id = $2`,
        [f.id, venueId, sort, f.name, f.outdoor ?? false, f.width, f.height, JSON.stringify(f.fixtures), f.north ?? null],
      );
      for (const t of f.tables) {
        const layout: Layout = { shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rot: t.rot, features: t.features, depositOverride: t.depositOverride ?? null };
        await this.writeTable(db, venueId, f, t, layout, null);
      }
      await this.writeJoined(db, venueId, f);
    }
    await db.query('UPDATE tables SET removed_at = now() WHERE venue_id = $1 AND removed_at IS NULL AND id <> ALL($2)', [venueId, placesOf(floors).map((t) => t.id)]);
    await db.query(
      `DELETE FROM floors f WHERE venue_id = $1 AND id <> ALL($2) AND NOT EXISTS (SELECT 1 FROM tables t WHERE t.floor_id = f.id)`,
      [venueId, floors.map((f) => f.id)],
    );
  }

  /** The tables on this floor that go together. */
  async writeJoined(db: Db, venueId: string, floor: Floor): Promise<void> {
    for (const j of floor.joined ?? []) {
      const one = asOneTable(floor, j);
      // Always in the same order, so that two people who are after the same tables wait for each other and do not get stuck.
      if (one) await this.writeTable(db, venueId, floor, { ...one, bookable: true }, {}, [...j.tables].sort());
    }
  }

  private async writeTable(db: Db, venueId: string, floor: Floor, t: FloorTable, layout: Layout | object, parts: string[] | null): Promise<void> {
    const { rowCount } = await db.query(
      `INSERT INTO tables (id, venue_id, floor_id, label, seats, min_party, bookable, layout, parts) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET floor_id = $3, label = $4, seats = $5, min_party = $6, bookable = $7, layout = $8, parts = $9, removed_at = NULL
         WHERE tables.venue_id = $2`,
      [t.id, venueId, floor.id, t.label, t.seats, t.minParty, t.bookable, layout, parts],
    );
    // Zero rows means the id belongs to another venue. Refuse rather than touch it.
    if (rowCount === 0) throw new SentoError('invalid', 'That table belongs to another venue');
  }
}
