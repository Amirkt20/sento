import type { Drink, Taste } from '@sento/core';
import { seeded } from './bookings.ts';

// Writes a menu for the sample places that do not have one of their own. Each
// dish is "name | share of the average bill | diet codes", so a dear place
// charges more for its leeks than a cheap one.

type Course = 'To start' | 'Mains' | 'Sweet';
const FOOD: Record<Taste, Record<Course, string[]>> = {
  steak: {
    'To start': ['Beef tartare, pickled mustard seed | .26 | df nf', 'Bone marrow on toast | .24 | nf', 'Charred leek, hazelnut | .2 | v gf'],
    Mains: ['Flat iron, 250 g | .48 | gf df nf', 'Ribeye, 350 g | .72 | gf nf', 'Onglet, shallots | .44 | gf nf', 'Celeriac steak, green pepper | .38 | v gf nf'],
    Sweet: ['Burnt cream | .15 | v gf nf', 'Chocolate, smoked salt | .16 | v gf'],
  },
  pizza: {
    'To start': ['Olives, orange peel | .2 | vg gf nf', 'Burrata, tomato | .42 | v gf nf', 'Garlic bread, rosemary | .22 | vg nf'],
    Mains: ['Margherita | .56 | v nf', 'Fennel sausage, chilli | .66 | nf', 'Marinara, oregano | .48 | vg nf', 'Goat’s cheese, honey, thyme | .64 | v nf'],
    Sweet: ['Tiramisù | .32 | v', 'Affogato | .24 | v gf nf'],
  },
  pasta: {
    'To start': ['Vitello tonnato | .34 | gf nf', 'Grilled artichoke | .28 | vg gf nf', 'Arancini, two pieces | .24 | v nf'],
    Mains: ['Tagliatelle, ragù | .52 | nf', 'Rigatoni, tomato, vodka | .48 | v nf', 'Linguine, clams | .6 | df nf', 'Gnocchi, sage butter | .5 | v nf'],
    Sweet: ['Panna cotta, blood orange | .22 | gf nf', 'Lemon tart | .22 | v nf'],
  },
  sushi: {
    'To start': ['Edamame, sea salt | .1 | vg gf nf', 'Mackerel, ginger | .16 | gf df nf', 'Tofu, spring onion | .13 | vg nf'],
    Mains: ['Nigiri, eight pieces | .46 | df nf', 'North Sea sashimi | .5 | gf df nf', 'Crab hand rolls, two | .34 | df nf', 'Aubergine, sweet miso | .28 | vg nf'],
    Sweet: ['Black sesame ice cream | .14 | v', 'Yuzu sorbet | .13 | vg gf nf'],
  },
  ramen: {
    'To start': ['Gyoza, five pieces | .34 | df nf', 'Smashed cucumber | .24 | vg nf', 'Karaage, lemon | .36 | df nf'],
    Mains: ['Tonkotsu, soft egg | .7 | df nf', 'Miso, corn, butter | .66 | v nf', 'Shiitake and kombu | .62 | vg nf', 'Dry noodles, chilli oil | .6 | vg'],
    Sweet: ['Matcha soft serve | .22 | v gf nf', 'Mochi, two pieces | .22 | vg'],
  },
  seafood: {
    'To start': ['Zeeland oysters, six | .44 | gf df nf', 'North Sea shrimp, brown toast | .34 | nf', 'Smoked eel, beetroot | .36 | gf nf'],
    Mains: ['Mussels, leek, cider | .5 | gf nf', 'Sole in butter | .74 | gf nf', 'Cod, samphire | .6 | gf nf', 'Barley, seaweed, mushrooms | .44 | vg nf'],
    Sweet: ['Buttermilk, strawberry | .18 | v gf nf', 'Sea buckthorn ice | .17 | vg gf nf'],
  },
  kebab: {
    'To start': ['Smoked aubergine, tomato | .28 | vg h gf nf', 'Yoghurt, cucumber, mint | .24 | v h gf nf', 'Lentil soup, lemon | .22 | vg h gf nf'],
    Mains: ['Lamb ribs over charcoal | .78 | h gf df nf', 'Adana, bulgur | .66 | h df nf', 'Chicken wings, sumac | .6 | h gf df nf', 'Grilled vegetables, freekeh | .54 | vg h nf'],
    Sweet: ['Künefe for two | .36 | v h', 'Rice pudding from the oven | .22 | v h gf nf'],
  },
  curry: {
    'To start': ['Bara, tamarind | .24 | vg h nf', 'Masala dosa, coconut | .42 | vg gf h nf', 'Pakora, green chutney | .26 | vg gf h nf'],
    Mains: ['Roti, chicken, long beans | .6 | h df nf', 'Lamb, black pepper | .72 | gf df h nf', 'Prawns, coconut, curry leaf | .76 | gf df h nf', 'Pumpkin, mustard seed | .54 | vg gf h nf'],
    Sweet: ['Coconut ice cream | .2 | vg gf h', 'Mango, lime | .18 | vg gf h nf'],
  },
  tacos: {
    'To start': ['Guacamole, totopos | .34 | vg gf nf', 'Esquites | .28 | v gf nf', 'Ceviche, lime, chilli | .44 | gf df nf'],
    Mains: ['Al pastor, two pieces | .38 | gf df nf', 'Beef birria, consommé | .5 | gf df nf', 'Fish, lime crema | .42 | gf nf', 'Mushroom, black beans | .36 | vg gf nf'],
    Sweet: ['Churros, cinnamon | .24 | v nf', 'Pineapple, chilli salt | .18 | vg gf nf'],
  },
  mezze: {
    'To start': ['Hummus, brown butter | .24 | v gf nf', 'Bread from the coals | .14 | vg nf', 'Whipped feta, honey | .26 | v gf nf'],
    Mains: ['Octopus, white beans | .52 | gf df nf', 'Lamb shoulder, dates | .62 | gf df nf', 'Hispi cabbage, tahini | .36 | vg gf nf', 'Halloumi, watermelon | .36 | v gf nf'],
    Sweet: ['Baklava | .2 | v', 'Labneh, sour cherry | .18 | v gf nf'],
  },
  garden: {
    'To start': ['Tomatoes, lovage | .28 | vg gf nf', 'Beetroot, horseradish, rye | .28 | vg nf', 'Leek vinaigrette | .27 | vg gf nf'],
    Mains: ['Pumpkin, white beans | .48 | vg gf nf', 'Celeriac from the ashes | .52 | v gf nf', 'Barley, mushrooms, thyme | .46 | vg nf', 'Pointed cabbage, seaweed butter | .46 | v gf nf'],
    Sweet: ['Poached pear, oat cream | .22 | vg nf', 'Carrot cake, sheep’s yoghurt | .22 | v'],
  },
  brunch: {
    'To start': ['Yoghurt, plum, rye crumble | .5 | v nf', 'Overnight oats, pear | .46 | vg', 'Croissant from the oven | .22 | v nf'],
    Mains: ['Eggs three ways, sourdough | .74 | v nf', 'Shakshuka | .8 | v gf nf', 'Pancake, bacon, syrup | .72 | nf', 'Mushrooms on toast | .74 | vg nf'],
    Sweet: ['Apple pie, whipped cream | .38 | v', 'Almond cake | .34 | v gf'],
  },
  rijsttafel: {
    'To start': ['Loempia, peanut | .2 | vg h', 'Prawn crackers, three sambals | .12 | h df nf', 'Soto ayam | .24 | h gf df nf'],
    Mains: ['Rice table, for each guest | .84 | h gf df', 'Rendang, eight hours | .56 | h gf df nf', 'Saté kambing | .5 | h df', 'Gado-gado, tempeh | .44 | vg h gf'],
    Sweet: ['Spekkoek | .16 | v h', 'Fried banana, palm sugar | .18 | vg h nf'],
  },
  dutch: {
    'To start': ['Bitterballen, mustard | .28 | nf', 'Pea soup, rye, bacon | .3 | nf', 'Old cheese croquettes | .28 | v nf'],
    Mains: ['Zoervleis, chips | .58 | nf', 'Hotchpot, smoked sausage | .52 | gf nf', 'Pike-perch, butter sauce | .66 | gf nf', 'Asparagus, egg, new potatoes | .6 | v gf nf'],
    Sweet: ['Stroopwafel parfait | .24 | v', 'Vlaai of the day | .2 | v nf'],
  },
};

/** "Name | price | diet codes | strength" */
const POUR: Record<Drink, string[]> = {
  wine: ['Limburg Auxerrois | 8 | vg | 12', 'House red, Dão | 7 | vg | 13', 'Riesling, dry | 8 | vg | 11.5', 'Orange wine, cloudy | 9 | vg | 12'],
  sparkling: ['Crémant | 9 | vg | 12', 'Pét-nat | 9 | vg | 11'],
  beer: ['Pilsner, 25 cl | 4 | vg | 5', 'Tripel from round the corner | 6 | vg | 8.5', 'Smoked porter | 6 | vg | 6.2', 'Hoppy, 0.3% | 5 | vg | 0.3'],
  jenever: ['Young jenever | 4 | vg | 35', 'Old jenever, from the barrel | 6 | vg | 38', 'Korenwijn, five years | 8 | vg | 40'],
  negroni: ['House negroni | 12 | vg | 24', 'Aperitivo spritz | 10 | vg | 9'],
  mojito: ['Mojito, brown sugar | 12 | vg | 13', 'Paloma, grapefruit salt | 12 | vg | 12'],
  whisky: ['Old fashioned | 13 | vg | 30', 'Dutch rye, neat | 9 | vg | 46'],
  sake: ['Junmai sake, 12 cl | 10 | vg | 15', 'Sparkling sake | 12 | vg | 7'],
  zero: ['Kombucha of the week | 5 | vg gf nf', 'Verbena and lemon | 5 | vg gf nf', 'Rhubarb spritz, no alcohol | 7 | vg gf nf'],
};
const SNACKS = ['Bitterballen, six | 9 | nf', 'Old cheese, mustard | 8 | v gf nf', 'Salted almonds | 5 | vg gf', 'Bread, seaweed butter | 6 | v nf', 'Pickles from the cellar | 6 | vg gf nf'];

export function writeMenu(seed: string, place: { tastes: readonly Taste[]; drinks: readonly Drink[]; avg: number }): string {
  const rnd = seeded(`${seed}|menu`);
  const pick = (from: readonly string[], n: number): string[] => {
    const left = [...from];
    return Array.from({ length: Math.min(n, left.length) }, () => left.splice(Math.floor(rnd() * left.length), 1)[0]!);
  };
  const priced = (dish: string): string => {
    const [name, share, diets] = dish.split('|').map((s) => s.trim());
    return `${name} | ${Math.max(4, Math.round(Number(share) * place.avg))} | ${diets}`;
  };
  const course = (title: Course, first: number, second: number): string[] => {
    const dishes = place.tastes.flatMap((t, i) => pick(FOOD[t][title], i === 0 ? first : second));
    return dishes.length ? [title, ...dishes.map(priced)] : [];
  };
  // Something without alcohol is on every list, whatever the place is known for.
  const drinks = [...place.drinks.flatMap((d, i) => pick(POUR[d], i === 0 ? 3 : 1)), ...(place.drinks.includes('zero') ? [] : pick(POUR.zero, 1))];
  return [
    ...course('To start', 3, 1), ...course('Mains', 3, 2), ...course('Sweet', 2, 0),
    place.tastes.length ? 'Drinks' : 'From the bar', ...drinks,
    ...(place.tastes.length ? [] : ['With it', ...pick(SNACKS, 3)]),
  ].join('\n');
}
