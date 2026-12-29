import type { SortKey } from './ranking.ts';
import type { Diet, Drink, Mood, ServiceKey, Taste, VenueFeature, VenueKind } from './types.ts';

/** What a sentence like "quiet dinner in Utrecht for 4 under 40" means as filters. */
export interface Wish {
  kind?: VenueKind;
  party?: number;
  time?: string;
  /** Days from today. */
  day?: number;
  service?: ServiceKey;
  /** In whole currency units, as the guest typed it. */
  maxPrice?: number;
  sort?: SortKey;
  quiet?: boolean;
  sunny?: boolean;
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  diets: Diet[];
  features: VenueFeature[];
  /** Words that matched nothing: a town, or the name of a venue. */
  rest: string;
}

// Every word list is keyed by what it means. Another language adds its words to
// the same lists, and the rest of this file stays as it is.
type Lexicon<T extends string> = Partial<Record<T, string[]>>;

const TASTE: Lexicon<Taste> = {
  steak: ['steakhouse', 'steak', 'beef', 'grill'],
  pizza: ['pizzeria', 'pizza'],
  pasta: ['pasta', 'italian'],
  sushi: ['sushi', 'omakase', 'japanese'],
  ramen: ['ramen', 'noodles', 'noodle'],
  seafood: ['seafood', 'oysters', 'oyster', 'mussels', 'fish'],
  kebab: ['kebab', 'kabab', 'persian', 'iranian', 'turkish'],
  curry: ['curry', 'indian', 'surinamese'],
  tacos: ['tacos', 'taco', 'mexican'],
  mezze: ['mezze', 'meze', 'tapas', 'small plates', 'lebanese'],
  garden: ['plant based', 'plant-based', 'vegetables'],
  brunch: ['brunch', 'pancakes'],
  rijsttafel: ['rijsttafel', 'rice table', 'indonesian', 'satay'],
  dutch: ['dutch', 'bitterballen', 'asparagus'],
};
const DRINK: Lexicon<Drink> = {
  wine: ['wine'],
  sparkling: ['champagne', 'sparkling'],
  beer: ['craft beer', 'beer'],
  jenever: ['jenever', 'genever'],
  negroni: ['negroni', 'spritz'],
  mojito: ['mojito'],
  whisky: ['whisky', 'whiskey', 'bourbon'],
  sake: ['sake'],
  zero: ['alcohol free', 'alcohol-free', 'zero proof', 'mocktails', 'mocktail'],
};
const MOOD: Lexicon<Mood> = {
  cocktail_lounge: ['cocktail bar', 'cocktails', 'cocktail', 'lounge'],
  wine_bar: ['wine bar'],
  pub: ['brown cafe', 'brown café', 'brown bar', 'pub'],
  rooftop: ['rooftop'],
  live_music: ['live music', 'jazz'],
};
const DIET: Lexicon<Diet> = {
  vegan: ['vegan'],
  vegetarian: ['vegetarian', 'veggie'],
  halal: ['halal'],
  kosher: ['kosher'],
  gluten_free: ['gluten free', 'gluten-free'],
  dairy_free: ['dairy free', 'dairy-free'],
  nut_free: ['nut free', 'nut-free'],
};
const FEATURE: Lexicon<VenueFeature> = {
  terrace: ['terrace', 'outside', 'outdoor', 'patio'],
  waterside: ['by the water', 'on the water', 'waterside', 'canal', 'harbour', 'beach'],
  view: ['with a view', 'view'],
  step_free: ['wheelchair', 'step free', 'step-free', 'accessible'],
  dogs: ['dog friendly', 'dogs', 'dog'],
  kids: ['kids', 'children', 'family'],
  private_room: ['private room'],
};
const SERVICE: Lexicon<ServiceKey> = {
  breakfast: ['breakfast'],
  lunch: ['lunch'],
  dinner: ['dinner'],
  late: ['late night', 'late'],
};
const SORT: Partial<Record<SortKey, string[]>> = {
  near: ['near me', 'nearby', 'closest'],
  rating_desc: ['best rated', 'top rated', 'best'],
  price_asc: ['cheapest', 'cheap'],
};
const QUIET = ['quiet', 'calm', 'romantic', 'date night', 'date'];
const SUNNY = ['in the sun', 'sunny', 'sunshine', 'sun'];
const BAR = ['bars', 'bar', 'drinks'];
const TODAY = ['tonight', 'today'];
const TOMORROW = ['tomorrow'];
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const FILLER = new Set('a an the and or with for in on at to of near around me my us i we want find book table place somewhere some good nice restaurant restaurants please'.split(' '));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function readWish(input: string): Wish {
  let text = ` ${input.toLowerCase().replace(/[,.!?]/g, ' ')} `;
  const wish: Wish = { tastes: [], drinks: [], moods: [], diets: [], features: [], rest: '' };

  const take = (pattern: RegExp): RegExpMatchArray | null => {
    const m = text.match(pattern);
    if (m) text = text.replace(m[0], ' ');
    return m;
  };
  const takeWord = (word: string) => take(new RegExp(`(?<=\\s)${escape(word)}(?=\\s)`));
  const takeAny = (words: string[]) => words.map(takeWord).some(Boolean);
  const takeAll = <T extends string>(lexicon: Lexicon<T>): T[] => {
    const found: T[] = [];
    for (const [key, words] of Object.entries(lexicon) as [T, string[]][]) {
      for (const w of words) if (takeWord(w) && !found.includes(key)) found.push(key);
    }
    return found;
  };

  const price = take(/(?<=\s)(?:under|below|less than|max|up to)\s*[€$£]?\s*(\d+)\s*[€$£]?(?:\s*(?:euros?|dollars?))?(?=\s)/);
  if (price) wish.maxPrice = Number(price[1]);

  const clock = take(/(?<=\s)(?:at|around)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=\s)/)
    ?? take(/(?<=\s)(\d{1,2}):(\d{2})\s*(am|pm)?(?=\s)/)
    ?? take(/(?<=\s)(\d{1,2})()\s*(am|pm)(?=\s)/);
  if (clock) {
    let hour = Number(clock[1]);
    if (clock[3] === 'pm' && hour < 12) hour += 12;
    if (clock[3] === 'am' && hour === 12) hour = 0;
    // "at 8" said about a restaurant means the evening.
    if (!clock[3] && hour >= 1 && hour <= 10 && !/breakfast|brunch/.test(text)) hour += 12;
    if (hour < 24) wish.time = `${String(hour).padStart(2, '0')}:${clock[2] || '00'}`;
  }

  const count = Object.keys(NUMBERS).join('|');
  const party = take(new RegExp(`(?<=\\s)(\\d{1,2}|${count})\\s*(?:people|persons|guests|of us)(?=\\s)`))
    ?? take(new RegExp(`(?<=\\s)(?:for|party of)\\s+(\\d{1,2}|${count})(?=\\s)`));
  if (party) wish.party = Number(party[1]) || NUMBERS[party[1]!];

  if (takeAny(TOMORROW)) wish.day = 1;
  else if (takeAny(TODAY)) wish.day = 0;
  if (takeAny(SUNNY)) wish.sunny = true;

  wish.moods = takeAll(MOOD);
  wish.features = takeAll(FEATURE);
  wish.drinks = takeAll(DRINK);
  wish.tastes = takeAll(TASTE);
  wish.diets = takeAll(DIET);
  wish.service = takeAll(SERVICE)[0];
  wish.sort = (takeAll(SORT as Lexicon<SortKey>) as SortKey[])[0];
  if (takeAny(QUIET)) wish.quiet = true;

  if (takeAny(BAR) || wish.moods.length || (wish.drinks.length && !wish.tastes.length)) wish.kind = 'bar';
  else if (wish.tastes.length || (wish.service && wish.service !== 'late')) wish.kind = 'restaurant';

  wish.rest = text.split(/\s+/).filter((w) => w && !FILLER.has(w)).join(' ');
  return wish;
}

/** Takes a place out of the words that are left: "korsi utrecht" is somewhere called Korsi, in Utrecht. The longest name wins. */
export function splitPlace<P>(rest: string, find: (words: string) => P | null): { place: P | null; name: string } {
  const words = rest.split(' ').filter(Boolean);
  for (let n = words.length; n > 0; n--) {
    for (let i = words.length - n; i >= 0; i--) {
      const place = find(words.slice(i, i + n).join(' '));
      if (place) return { place, name: [...words.slice(0, i), ...words.slice(i + n)].join(' ') };
    }
  }
  return { place: null, name: rest };
}
