import { describe, expect, it } from 'vitest';
import { readMenu } from '../src/index.ts';

let n = 0;
const read = (text: string) => readMenu(text, { newId: () => `m${n++}`, unit: 100, other: 'Menu' });
/** "Section: dish 14.50 (note) [diets] 12%" in short. */
const short = (text: string) => read(text).sections.map((s) => [s.title, ...s.items.map((i) => [i.name, i.price, ...(i.note ? [i.note] : []), ...(i.diets.length ? [i.diets.join('+')] : []), ...(i.abv === undefined ? [] : [`${i.abv}%`])])]);

describe('a menu that somebody pastes', () => {
  it('is read the way it stands on a Dutch website', () => {
    expect(short(`
VOORGERECHTEN
Rundercarpaccio  € 14,50
truffelmayonaise, Parmezaan, pijnboompitten
Soep van de dag (v) ........ 7,-
Geitenkaas, honing, walnoot (v, gf) 12,5

HOOFDGERECHTEN
Bavette 250 gram | frieten, pepersaus | 26,50
Zeebaars met venkel 28
Aubergine uit de oven, tahin (vg)   19.00

Nagerechten
Dame blanche 8,50
`)).toEqual([
      ['Voorgerechten', ['Rundercarpaccio', 1450, 'truffelmayonaise, Parmezaan, pijnboompitten'], ['Soep van de dag', 700, 'vegetarian'], ['Geitenkaas, honing, walnoot', 1250, 'vegetarian+gluten_free']],
      ['Hoofdgerechten', ['Bavette 250 gram', 2650, 'frieten, pepersaus'], ['Zeebaars met venkel', 2800], ['Aubergine uit de oven, tahin', 1900, 'vegetarian+vegan+dairy_free']],
      ['Nagerechten', ['Dame blanche', 850]],
    ]);
  });
  it('has its headings and descriptions told apart without empty lines', () => {
    expect(short(`Starters
Carpaccio 14
truffle mayonnaise
Soup of the day 7
Mains
Bavette - chips and pepper sauce 26
Sides:
Chips 6`)).toEqual([
      ['Starters', ['Carpaccio', 1400, 'truffle mayonnaise'], ['Soup of the day', 700]], ['Mains', ['Bavette', 2600, 'chips and pepper sauce']], ['Sides', ['Chips', 600]],
    ]);
  });
  it('can have its prices on a line of their own, as a PDF does', () => {
    expect(short(`Voorgerechten

Carpaccio
rundvlees, truffel, rucola
14,50
Oesters per stuk
€ 4,75

Hoofdgerechten

Tournedos
€ 38`)).toEqual([['Voorgerechten', ['Carpaccio', 1450, 'rundvlees, truffel, rucola'], ['Oesters per stuk', 475]], ['Hoofdgerechten', ['Tournedos', 3800]]]);
  });
  it('does not take a weight, a year or a glass for a price', () => {
    expect(short(`Mains
Rib-eye 400
from Galicia 42
Drinks
Cola 0,33
Cola 0,33 3,50
Rioja 2019 35`)).toEqual([['Mains', ['Rib-eye 400', 4200, 'from Galicia']], ['Drinks', ['Cola 0,33', 350], ['Rioja 2019', 3500, '12.5%']]]);
  });
  it('can be written without a single capital', () => {
    expect(short(`voorgerechten
carpaccio, truffel 14
soep van de dag 7
hoofdgerechten
bavette, pepersaus 26`)).toEqual([['voorgerechten', ['carpaccio, truffel', 1400], ['soep van de dag', 700]], ['hoofdgerechten', ['bavette, pepersaus', 2600]]]);
  });
  it('knows a glass from a bottle, and keeps both prices', () => {
    expect(short(`Wijnen
Huiswijn rood 13,5% 5,50 / 27,50`)).toEqual([['Wijnen', ['Huiswijn rood', 550, '5,50 / 27,50', '13.5%']]]);
  });
  it('guesses the alcohol of a drink, says so, and leaves out what has none', () => {
    const { sections, guessed } = read(`Bieren
Pils van het vat 3,60
Weizen 5,4% 6
Weizen 0.0 5
Warme dranken
Koffie 3
Cocktails
Negroni 12
Virgin mojito 9`);
    const of = Object.fromEntries(sections.flatMap((s) => s.items).map((i) => [i.name, [i.abv, guessed.includes(i.id)]]));
    expect(of).toEqual({ 'Pils van het vat': [5, true], Weizen: [5.4, false], 'Weizen 0.0': [undefined, false], Koffie: [undefined, false], Negroni: [15, true], 'Virgin mojito': [undefined, false] });
  });
  it('believes "vegan", but not "can be made vegan"', () => {
    expect(short(`Curry, vegan 16
Burger, can be made vegan 15
Salade, ook vegan mogelijk 13
Chocolate cake 70% (gluten-free) 8`)).toEqual([['Menu', ['Curry, vegan', 1600, 'vegetarian+vegan+dairy_free'], ['Burger, can be made vegan', 1500], ['Salade, ook vegan mogelijk', 1300], ['Chocolate cake 70% (gluten-free)', 800, 'gluten_free']]]);
  });
  it('makes nothing out of a text that is no menu', () => {
    expect(read('').sections).toEqual([]);
    expect(read('Welcome to our restaurant.\nWe are open every day.\n\nSee you soon!').sections).toEqual([]);
    expect(read('12\n14\n\n€').sections).toEqual([]);
  });
  it('stays quick with the longest text that somebody can send', () => {
    const start = performance.now();
    read(`${'. '.repeat(20_000)}\n${'a'.repeat(20_000)}\n${'Dish 12\n'.repeat(2000)}`);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
