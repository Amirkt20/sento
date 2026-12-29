import { SentoError, type Photo } from '@sento/core';
import { newId, regionOf, type Databases, type Db } from './db.ts';

/** A phone sends about 200 kB. This leaves room for a detailed one. */
export const PHOTO_BYTES = 1024 * 1024;
/** How many a venue can have lying about, used or not. Fewer until somebody has looked at the place. */
const MOST = { open: 60, new: 20, declined: 0 };
/** How much room all places that nobody has looked at yet may take together: anybody can sign one up. */
const ROOM = 200 * 1024 * 1024;

export interface Picture {
  type: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
}

/** What a file really is, read from its first bytes. The name and type it came with prove nothing. */
export function lookAt(b: Buffer): Picture | null {
  if (b.length < 32) return null;
  if (b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return { type: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { type: 'image/webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { type: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return kind === 'VP8 ' ? { type: 'image/webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff } : null;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // A JPEG is a row of labelled parts. The one that starts the picture itself says how large it is.
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return null;
    const label = b[at + 1]!;
    if (label === 0xff) {
      at++; // padding
      continue;
    }
    if (label >= 0xc0 && label <= 0xcf && label !== 0xc4 && label !== 0xc8 && label !== 0xcc) return { type: 'image/jpeg', width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

export class Photos {
  constructor(private readonly dbs: Databases) {}

  async add(venueId: string, bytes: Buffer): Promise<Photo> {
    const picture = lookAt(bytes);
    if (!picture || Math.min(picture.width, picture.height) < 100 || Math.max(picture.width, picture.height) > 6000) throw new SentoError('photo_refused', 'That is not a picture we can use');
    const id = newId(`${regionOf(venueId)}_i`);
    const { rowCount } = await this.dbs.forId(venueId).query(
      `INSERT INTO photos (id, venue_id, type, width, height, bytes)
       SELECT $1, v.id, $3, $4, $5, $6 FROM venues v
        WHERE v.id = $2 AND (SELECT count(*) FROM photos WHERE venue_id = v.id) < ($7::jsonb ->> v.state)::int
          AND (v.state = 'open' OR (SELECT COALESCE(sum(octet_length(p.bytes)), 0) FROM photos p JOIN venues o ON o.id = p.venue_id WHERE o.state <> 'open') < $8)`,
      [id, venueId, picture.type, picture.width, picture.height, bytes, MOST, ROOM]);
    if (!rowCount) throw new SentoError('no_room', 'Remove some pictures first');
    return { id, width: picture.width, height: picture.height };
  }

  async read(id: string): Promise<{ type: string; bytes: Buffer }> {
    const { rows } = await this.dbs.forId(id).query<{ type: string; bytes: Buffer }>('SELECT type, bytes FROM photos WHERE id = $1', [id]);
    if (!rows[0]) throw new SentoError('not_found', 'No such picture');
    return rows[0];
  }

  /** These pictures, in this order, as far as they belong to this venue. */
  async of(db: Db, venueId: string, ids: readonly string[]): Promise<Photo[]> {
    const { rows } = await db.query<Photo>('SELECT id, width, height FROM photos WHERE venue_id = $1 AND id = ANY($2)', [venueId, ids]);
    const found = new Map(rows.map((r) => [r.id, r]));
    if (ids.some((id) => !found.has(id))) throw new SentoError('invalid', 'That picture belongs to another venue');
    return [...new Set(ids)].map((id) => found.get(id)!);
  }

  /** Pictures that were sent a day ago and that nobody put anywhere, or whose place turned out not to exist. */
  async tidy(db: Db): Promise<void> {
    await db.query(
      `DELETE FROM photos p USING venues v WHERE v.id = p.venue_id AND p.created_at < now() - interval '1 day'
          AND (v.state = 'declined'
            OR NOT v.doc->'photos' @> jsonb_build_array(jsonb_build_object('id', p.id))
           AND NOT v.doc->'offers' @> jsonb_build_array(jsonb_build_object('photo', jsonb_build_object('id', p.id))))`);
  }
}
