import type { Diet, MenuItem, MenuSection, Minor } from './types.ts';

// Reads a menu that somebody pastes from a website, a PDF or a document. It is
// a first draft: the owner looks it over before any guest sees it.

const VEGAN: Diet[] = ['vegetarian', 'vegan', 'dairy_free'];
/** The marks behind a dish. Only those that mean one thing everywhere: an "n" can be with nuts or without. */
const MARKS: Record<string, Diet[]> = { v: ['vegetarian'], vega: ['vegetarian'], vg: VEGAN, ve: VEGAN, vegan: VEGAN, gf: ['gluten_free'], gv: ['gluten_free'], df: ['dairy_free'], nf: ['nut_free'], halal: ['halal'], h: ['halal'], kosher: ['kosher'] };
const WORDS: [RegExp, Diet[]][] = [
  [/\bvegan(istisch)?\b/i, VEGAN], [/\bvegetari(an|sch)e?\b/i, ['vegetarian']], [/\bgluten[- ]?(free|vrij)\b/i, ['gluten_free']],
  [/\b(dairy[- ]?free|zuivelvrij)\b/i, ['dairy_free']], [/\b(nut[- ]?free|notenvrij)\b/i, ['nut_free']], [/\bhalal\b/i, ['halal']], [/\b(kosher|koosjer)\b/i, ['kosher']],
];
/** "Can be made vegan" is not vegan. */
const MAYBE = /\b(option|optie|possible|mogelijk|request|verzoek|can be|kan|also|ook|not|niet|geen|instead)\b/i;

const SOBER = /\b0[.,]0\b|\b0 ?%|alcohol[- ]?(free|vrij)|non[- ]alcoholic|\bvirgin\b|mocktail/i;
/** What drinks usually have, for menus that do not say it. Rather a wrong percentage to correct than wine on the phone of somebody of fifteen. */
const USUAL: [RegExp, number][] = [
  [/\b(gin|jenever|vodka|wodka|rum|whisk(e)?y|bourbon|tequila|mezcal|cognac|brandy|grappa|spirits|sterke? drank|gedistilleerd)\b(?!.*\b(tonic|fizz|cola)\b)/i, 40],
  [/\b(port|porto|sherry|vermouth|madeira)\b/i, 18], [/\b(li[qk]u?eu?r|limoncello|amaretto|aperol|campari|baileys)\b/i, 20],
  [/\b(cocktails?|negroni|martini|margarita|mojito|daiquiri|spritz|sour|old fashioned|gin.?(and|&|en)?.?tonic|gin fizz)\b/i, 15],
  [/\b(champagne|prosecco|cava|cr[eé]mant|bubbels|sparkling wines?|mousserend)\b/i, 12], [/\b(wijn(en)?|huiswijn|wines?|ros[eé]|chardonnay|sauvignon|riesling|merlot|rioja|pinot|malbec|tempranillo|syrah|shiraz|chianti|bordeaux)\b/i, 12.5],
  [/\b(bier(en|tje)?|beers?|pils(ner)?|ipa|weizen|tripel|dubbel|quadrupel|stout|lager|ale|witbier|radler|cider)\b/i, 5],
];

const CURRENCY = '€|\\beur\\b|\\beuro\\b';
/** The price at the end of a line, with whatever mark, dots or dashes stand around it. */
const PRICE = new RegExp(`(?:^|(?<=[\\s.·…_|–—:/(-])|(?<=€))(${CURRENCY})?\\s*(\\d{1,4})(?:[.,](\\d{1,2}|[-–—]{1,2}))?\\s*(${CURRENCY})?\\s*(?:p\\.? ?p\\.?|each|per stuk)?[)\\s]*$`, 'i');

function priceAt(line: string, unit: number): { price: Minor; rest: string } | null {
  const m = PRICE.exec(line);
  if (!m) return null;
  const [, before, whole, cents, after] = m;
  const amount = Number(whole) + (cents && /\d/.test(cents) ? Number(cents.padEnd(2, '0')) / 100 : 0);
  // "Cola 0,33" is a glass, "Rioja 2019" a year and "Rib-eye 400" a weight.
  const sure = Boolean(before || after || (cents && amount >= 1));
  if (!sure && (cents || amount < 1 || amount > 150)) return null;
  return { price: Math.round(amount * unit), rest: line.slice(0, m.index).replace(/[\s.·…_|–—:/(-]+$/, '') };
}

/** Takes the marks and the percentage out of a line, and says what they mean. */
function meaning(line: string): { text: string; diets: Diet[]; abv?: number } {
  const diets = new Set<Diet>();
  let text = line.replace(/[([]([a-z, /+&]{1,24})[)\]]/gi, (all, inside: string) => {
    const marks = inside.toLowerCase().split(/[\s,/+&]+/).filter(Boolean);
    if (!marks.length || !marks.every((x) => x in MARKS)) return all;
    marks.forEach((x) => MARKS[x]!.forEach((d) => diets.add(d)));
    return '';
  });
  if (!MAYBE.test(line)) for (const [word, means] of WORDS) if (word.test(line)) means.forEach((d) => diets.add(d));
  let abv: number | undefined;
  if (!/choco|cacao|cocoa|rund|beef|puur/i.test(line)) {
    text = text.replace(/[(,]?\s*(\d{1,2}(?:[.,]\d)?)\s?%\s*(?:vol\.?|abv|alc\.?)?\)?/i, (all, n: string) => {
      const value = Number(n.replace(',', '.'));
      if (value > 60) return all;
      abv = value;
      return ' ';
    });
  }
  return { text: text.replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').trim(), diets: [...diets], ...(abv === undefined ? {} : { abv }) };
}

const usual = (text: string): number | undefined => (SOBER.test(text) ? undefined : USUAL.find(([word]) => word.test(text))?.[1]);
/** "VOORGERECHTEN" becomes "Voorgerechten". */
const calm = (title: string): string => (title.length > 4 && title === title.toUpperCase() ? title[0] + title.slice(1).toLowerCase() : title);
const shorten = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

const SMALL = /^[a-zà-þ]/;

export interface ReadMenu {
  sections: MenuSection[];
  /** Drinks whose alcohol is our guess, because the menu does not say it. */
  guessed: string[];
}

/** `unit` is how many cents go in one: a hundred for the euro. `other` is what a dish without a heading stands under. */
export function readMenu(text: string, { newId, unit, other }: { newId: () => string; unit: number; other: string }): ReadMenu {
  const lines = text.split(/\r?\n/).map((x) => x.replace(/\u00a0/g, ' ').replace(/^[\s•*·▪–—-]+/, '').trimEnd());
  const sections: MenuSection[] = [];
  const guessed: string[] = [];
  const at: { section: MenuSection | null; dish: MenuItem | null } = { section: null, dish: null };
  /** Lines without a price that we have not placed yet. */
  let waiting: string[] = [];
  /** Whether there was an empty line just before. */
  let alone = true;
  // Some menus are written without a single capital.
  const small = lines.filter((x) => SMALL.test(x)).length > lines.filter(Boolean).length * 0.6;

  /** A heading stands alone, shouts, or is a few words with a capital. Anything else under a dish says what is in it. */
  const isHeading = (line: string): boolean => /:$/.test(line) || (line.length <= 40
    && (alone || (/[A-ZÀ-Þ]/.test(line) && line === line.toUpperCase()) || ((small || !SMALL.test(line)) && !/[,;]/.test(line) && line.split(' ').length <= 3)));

  const open = (title: string): MenuSection => {
    const section = { id: newId(), title: shorten(calm(title.replace(/:$/, '')), 40), items: [] };
    sections.push(section);
    [at.section, at.dish] = [section, null];
    return section;
  };
  const add = (name: string, price: Minor, more: string[]) => {
    const section = at.section ?? open(other);
    // "Carpaccio | truffle mayonnaise" and "Carpaccio - truffle mayonnaise" are a dish and what is in it.
    const [first, ...rest] = name.split(/\s+[|–—-]\s+|\s{3,}|\t+/).filter((x) => x.trim());
    const said = [first ?? name, ...rest, ...more].map(meaning);
    let title = said[0]!.text;
    let note = said.slice(1).map((x) => x.text).filter(Boolean).join(', ');
    const comma = title.indexOf(',');
    if (title.length > 60 && comma > 2) [title, note] = [title.slice(0, comma), [title.slice(comma + 1).trim(), note].filter(Boolean).join(', ')];
    const known = said.find((x) => x.abv !== undefined)?.abv;
    const guess = known === undefined && !SOBER.test(title) ? usual(title) ?? usual(section.title) : undefined;
    const abv = known ?? guess;
    const dish: MenuItem = {
      id: newId(), name: shorten(title, 80), price, diets: [...new Set(said.flatMap((x) => x.diets))],
      ...(note ? { note: shorten(note, 200) } : {}), ...(abv === undefined ? {} : { abv }),
    };
    if (guess !== undefined) guessed.push(dish.id);
    section.items.push(dish);
    at.dish = dish;
  };
  /** The price came last: a heading perhaps, then the dish, then what is in it. */
  const place = (all: string[], price: Minor) => {
    const [head, next, ...more] = all;
    if (next && isHeading(head!) && !SMALL.test(next) && next.length <= 60) {
      open(head!);
      add(next, price, more);
    } else add(head!, price, all.slice(1));
  };

  for (const line of [...lines, '']) {
    if (!line.trim()) {
      // What still waits for a price before an empty line is a heading, if it is short enough for one.
      alone = true;
      if (waiting.length && isHeading(waiting[0]!)) open(waiting[0]!);
      [waiting, at.dish] = [[], null];
      continue;
    }
    const last = priceAt(line, unit);
    const both = last && /\d\s*[/|]\s*(€\s*)?[\d.,–-]+\s*$/.test(line) ? priceAt(last.rest, unit) : null;
    const found = both ?? last;
    if (!found) {
      if (at.dish && !isHeading(line)) at.dish.note = shorten([at.dish.note, meaning(line).text].filter(Boolean).join(', '), 200);
      else {
        at.dish = null;
        waiting.push(line);
      }
    } else {
      const name = /[a-zà-þ]{2}/i.test(found.rest) ? found.rest : '';
      if (name && !(waiting.length && SMALL.test(name) && !small)) {
        if (waiting.length) open(waiting[0]!);
        add(name, found.price, both ? [line.slice(name.length).replace(/^[\s.·…_|–—:(-]+/, '').trim()] : []);
      } else if (waiting.length) place(name ? [...waiting, name] : waiting, found.price);
      waiting = [];
    }
    alone = false;
  }
  const kept = sections.filter((x) => x.items.length > 0);
  return { sections: kept, guessed };
}
