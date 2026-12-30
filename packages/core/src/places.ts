import { distanceMetres } from './geo.ts';
import type { LatLng } from './types.ts';

/** The file that `make-maps.py` writes: every town and postcode of the country. */
export interface PlacesFile {
  provinces: Record<string, string>;
  /** The name people also use, by the name we show. */
  also: Record<string, string>;
  towns: [name: string, province: string, lat: number, lng: number, size: number][];
  postcodes: [code: number, town: number, lat: number, lng: number][];
}

export interface Place {
  /** "Maastricht" or "6211" */
  name: string;
  town: string;
  province: string;
  at: LatLng;
}

export interface PlaceBook {
  /** An exact name, another name people use for it, or a postcode with or without its letters. */
  find(text: string): Place | null;
  /** For the search box, the largest towns first. */
  suggest(text: string, limit?: number): Place[];
  /** The town whose postcode area is nearest. */
  townAt(at: LatLng): Place & { size: number };
  /** The largest towns, for labels on the map. */
  largest(limit: number): (Place & { size: number })[];
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f’'`]/g, '').replace(/-/g, ' ').trim().toLowerCase();

export function placeBook(file: PlacesFile): PlaceBook {
  const towns = file.towns.map(([name, province, lat, lng, size]) => ({
    size, keys: [name, file.also[name]].filter((n) => n !== undefined).map(plain),
    place: { name, town: name, province: file.provinces[province] ?? province, at: { lat, lng } } satisfies Place,
  }));
  const postcode = ([code, town, lat, lng]: PlacesFile['postcodes'][number]): Place => ({ ...towns[town]!.place, name: String(code), at: { lat, lng } });
  const byCode = new Map(file.postcodes.map((p) => [p[0], p]));
  const CODE = /^(\d{1,4})\s*[a-z]{0,2}$/;

  return {
    find(text) {
      const key = plain(text);
      const code = CODE.exec(key);
      if (code) {
        const row = byCode.get(Number(code[1]));
        return row ? postcode(row) : null;
      }
      return towns.find((t) => t.keys.includes(key))?.place ?? null;
    },
    suggest(text, limit = 6) {
      const key = plain(text);
      if (!key) return [];
      const code = CODE.exec(key);
      if (code) {
        const digits = code[1]!;
        return file.postcodes.filter((p) => String(p[0]).startsWith(digits)).slice(0, limit).map(postcode);
      }
      // Towns that start with it, then towns with a word that does. The file is sorted by size already.
      const starts = towns.filter((t) => t.keys.some((k) => k.startsWith(key)));
      const words = towns.filter((t) => !starts.includes(t) && t.keys.some((k) => k.split(' ').some((w) => w.startsWith(key))));
      return [...starts, ...words].slice(0, limit).map((t) => t.place);
    },
    townAt(at) {
      let best = file.postcodes[0]!;
      let least = Infinity;
      for (const p of file.postcodes) {
        const d = distanceMetres(at, { lat: p[2], lng: p[3] });
        if (d < least) [best, least] = [p, d];
      }
      const town = towns[best[1]]!;
      return { ...town.place, size: town.size };
    },
    largest: (limit) => towns.slice(0, limit).map((t) => ({ ...t.place, size: t.size })),
  };
}

/** There is a Grote Markt in eighteen towns. Streets with the same name go in the order of their towns, the largest first, and all others stay where they are. */
export function largestFirst<T extends { street: string; at: LatLng }>(found: readonly T[], book: Pick<PlaceBook, 'townAt'>): T[] {
  const left = found.map((f) => ({ f, size: book.townAt(f.at).size })).sort((a, b) => b.size - a.size);
  return found.map(({ street }) => left.splice(left.findIndex((l) => l.f.street === street), 1)[0]!.f);
}
