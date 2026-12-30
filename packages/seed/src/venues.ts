import {
  addDays, fromMajor,
  type DepositPolicy, type Diet, type Drink, type MenuSection, type Mood, type ServiceHours, type ServiceKey,
  type Taste, type Venue, type VenueFeature, type VenueKind, type VenueLook,
} from '@sento/core';
import { seeded } from './bookings.ts';
import { makeFloors, type TemplateName } from './floors.ts';
import { writeMenu } from './kitchen.ts';
import { marketById } from './markets.ts';
import { ALWAYS, SKETCHES, WORKDAYS, type SampleOffer, type Sketch } from './netherlands.ts';

// Every place below is invented. None of these restaurants or bars exists.

const DIET_CODES: Record<string, Diet[]> = {
  v: ['vegetarian'], vg: ['vegetarian', 'vegan', 'dairy_free'], h: ['halal'], k: ['kosher'],
  gf: ['gluten_free'], df: ['dairy_free'], nf: ['nut_free'],
};

/** "Name | price | diet codes | abv" per line; a line without a bar starts a section. */
function menu(venueId: string, currency: string, text: string): MenuSection[] {
  const sections: MenuSection[] = [];
  let n = 0;
  for (const raw of text.trim().split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.includes('|')) {
      sections.push({ id: `${venueId}_s${sections.length}`, title: line, items: [] });
      continue;
    }
    const [name, price, codes = '', abv = ''] = line.split('|').map((s) => s.trim());
    const diets = [...new Set(codes.split(' ').filter(Boolean).flatMap((c) => DIET_CODES[c] ?? []))];
    sections.at(-1)!.items.push({
      id: `${venueId}_m${n++}`, name: name!, price: fromMajor(Number(price), currency), diets,
      ...(abv ? { abv: Number(abv) } : {}),
    });
  }
  return sections;
}

const ALL = [0, 1, 2, 3, 4, 5, 6];
const service = (key: ServiceKey, opens: string, closes: string, lastSeating: string, turnMinutes: number, days = ALL): ServiceHours =>
  ({ key, enabled: true, opens, closes, lastSeating, turnMinutes, days });

const BREAKFAST = service('breakfast', '08:00', '11:30', '10:30', 60);
const LUNCH = service('lunch', '12:00', '15:30', '14:00', 90);
const DINNER = service('dinner', '17:30', '23:30', '21:30', 120);
const EVENING = service('late', '17:00', '01:00', '23:00', 120);
const off = (s: ServiceHours): ServiceHours => ({ ...s, enabled: false });

interface Spec {
  id: string;
  town: string;
  kind?: VenueKind;
  name: string;
  area: string;
  at: [lat: number, lng: number];
  about: string;
  tastes?: Taste[];
  drinks?: Drink[];
  moods?: Mood[];
  diets?: Diet[];
  features?: VenueFeature[];
  avg: number;
  tier?: Venue['tier'];
  stars: [average: number, count: number];
  minAge?: number;
  dry?: boolean;
  services?: ServiceHours[];
  deposit: Partial<Omit<DepositPolicy, 'amount' | 'byService'>> & { amount: number; byService?: Partial<Record<ServiceKey, number>> };
  look: VenueLook;
  room: TemplateName;
  mirror?: boolean;
  /** Which way the top of the plan looks. */
  north?: number;
  menu: string;
  offers?: SampleOffer[];
}

const SPECS: Spec[] = [
  // ── Restaurants ──────────────────────────────────────────────────────────
  {
    id: 'eu_rookrund', town: 'Amsterdam', name: 'Rook & Rund', area: 'Oude Pijp', at: [52.3561, 4.8936],
    about: 'Dry-aged beef over oak and vine cuttings. The grill is in the room, so ask for table 7 if you like to watch it.',
    tastes: ['steak', 'seafood'], drinks: ['wine', 'negroni', 'whisky'], diets: ['gluten_free', 'nut_free', 'dairy_free', 'halal'],
    features: ['open_kitchen', 'step_free'], avg: 58, tier: 'smart', stars: [4.7, 1284],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 15, byService: { lunch: 10 } },
    look: { surface: 'oak', plates: ['steak'], glasses: ['wine'] }, room: 'bistro',
    menu: `To start
      Bone marrow, parsley, grilled sourdough | 14 | nf
      Beef tartare, smoked egg yolk | 16 | gf nf
      Charred leeks, hazelnut, brown butter | 13 | v gf
      From the grill
      Bavette, 250 g | 27 | gf df nf h
      Dry-aged ribeye, 400 g | 46 | gf nf h
      Whole sea bass, fennel | 32 | gf df nf
      Celeriac steak, pepper sauce | 23 | v gf
      On the side
      Beef-fat chips | 6 | gf df nf
      Grilled gem, anchovy | 7 | gf nf
      Drinks
      House red, Rhône | 7 | vg | 13.5
      Smoked negroni | 13 | vg | 24
      Verjus spritz | 7 | vg`,
    offers: [{ kind: 'offer', title: 'Butcher’s lunch', body: 'Bavette, chips and a glass of red or verjus for €29.', days: ALWAYS, week: WORKDAYS, services: ['lunch'] },
      { kind: 'event', title: 'Carving night', body: 'A whole rib of beef, carved at your table. Until there is none left.', days: ALWAYS, week: [4, 5, 6], services: ['dinner'] }],
  },
  {
    id: 'eu_zevenbrug', town: 'Amsterdam', name: 'Osteria Zevenbrug', area: 'Grachtengordel-Zuid', at: [52.3641, 4.8958],
    about: 'Fresh pasta rolled each morning, a short list of wines and a long lunch on Sundays.',
    tastes: ['pasta', 'pizza'], drinks: ['wine', 'sparkling', 'negroni'], diets: ['vegetarian', 'nut_free'],
    features: ['terrace', 'view', 'kids'], avg: 38, tier: 'casual', stars: [4.6, 2140],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 10, byService: { lunch: 5 } },
    look: { surface: 'check', plates: ['pasta'], glasses: ['wine'] }, room: 'long_room', north: 25,
    menu: `Antipasti
      Burrata, blood orange, basil | 14 | v gf nf
      Fritto misto | 15 | nf
      Focaccia, rosemary, sea salt | 6 | vg nf
      Pasta
      Tagliatelle al ragù | 19 | nf
      Cacio e pepe | 17 | v nf
      Ravioli, pumpkin, sage | 18 | v nf
      Spaghetti vongole | 21 | df nf
      Dolci
      Tiramisù | 9 | v
      Lemon sorbet | 7 | vg gf nf
      Drinks
      Franciacorta | 11 | vg | 12.5
      Barbera d’Asti | 8 | vg | 14
      Blood orange soda | 5 | vg`,
    offers: [{ kind: 'event', title: 'Hands-on pasta night', body: 'Roll your own tagliatelle with the chef, then eat it. Seats at tables 5 and 7.', days: ALWAYS, week: [1], services: ['dinner'] }],
  },
  {
    id: 'eu_fornotulp', town: 'Amsterdam', name: 'Forno Tulp', area: 'Jordaan', at: [52.3752, 4.8806],
    about: 'Wood-fired pizza with a 48-hour dough. Loud, quick to smile, good with children before seven.',
    tastes: ['pizza', 'pasta'], drinks: ['beer', 'wine'], diets: ['vegetarian', 'vegan', 'nut_free'],
    features: ['terrace', 'kids', 'dogs', 'open_kitchen'], avg: 24, tier: 'casual', stars: [4.4, 3310],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { mode: 'per_table', amount: 10, freeCancelHours: 4 },
    look: { surface: 'linen', plates: ['pizza'], glasses: ['beer'] }, room: 'long_room', north: 95, mirror: true,
    menu: `Pizza
      Margherita, buffalo mozzarella | 14 | v nf
      Diavola, honey, chilli | 16 | nf
      Marinara, wild oregano | 11 | vg nf
      Potato, rosemary, smoked scamorza | 15 | v nf
      Before and after
      Olives, orange peel | 5 | vg gf nf
      Rocket, pear, pecorino | 9 | v gf nf
      Panna cotta, rhubarb | 7 | gf nf
      Drinks
      Pilsner, 30 cl | 5 | vg | 5
      House white | 6 | vg | 12
      Lemonade | 4 | vg`,
  },
  {
    id: 'eu_kawakade', town: 'Amsterdam', name: 'Kawa Kade', area: 'Haarlemmerbuurt', at: [52.3829, 4.8879],
    about: 'Eight seats at the counter, a quiet room behind it. The fish is North Sea first, Japan second.',
    tastes: ['sushi', 'seafood', 'ramen'], drinks: ['sake', 'beer', 'whisky'], diets: ['dairy_free', 'nut_free'],
    features: ['open_kitchen', 'view'], avg: 64, tier: 'smart', stars: [4.8, 906],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 20, graceMinutes: 10 },
    look: { surface: 'lacquer', plates: ['sushi'], glasses: ['sake'] }, room: 'counter',
    menu: `Counter
      Twelve pieces, chef’s choice | 48 | df nf
      Mackerel, vinegar, ginger | 9 | df nf
      Scallop, yuzu, sea salt | 11 | df gf nf
      Hand roll, crab | 12 | df nf
      Kitchen
      Miso aubergine | 13 | vg nf
      Dashi, clams, spring onion | 12 | df nf
      Black sesame ice cream | 8 | v
      Drinks
      Junmai sake, 12 cl | 11 | vg | 15
      Japanese lager | 6 | vg | 5
      Cold-brew sencha | 5 | vg`,
  },
  {
    id: 'eu_ramenregen', town: 'Amsterdam', name: 'Ramen Regen', area: 'Nieuwmarkt/Lastage', at: [52.3719, 4.9013],
    about: 'Deep bowls for wet evenings. Broths simmer for eighteen hours; one of them has never met an animal.',
    tastes: ['ramen'], drinks: ['beer', 'sake', 'zero'], diets: ['vegan', 'vegetarian', 'dairy_free', 'nut_free'],
    features: ['open_kitchen', 'step_free'], avg: 22, tier: 'casual', stars: [4.5, 1875],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { mode: 'per_table', amount: 8, freeCancelHours: 2 },
    look: { surface: 'slate', plates: ['ramen'], glasses: ['beer'] }, room: 'counter', mirror: true,
    menu: `Bowls
      Tonkotsu, pork belly, soft egg | 17 | df nf
      Miso, roast corn, butter | 16 | v nf
      Shiitake and kombu | 15 | vg nf
      Cold sesame noodles | 14 | vg
      Small things
      Gyoza, five pieces | 8 | df nf
      Smashed cucumber | 6 | vg nf
      Drinks
      Rice lager | 6 | vg | 4.8
      Yuzu soda | 5 | vg`,
  },
  {
    id: 'eu_korsi', town: 'Amsterdam', name: 'Korsi', area: 'Oosterparkbuurt', at: [52.3602, 4.9151],
    about: 'Persian home cooking. A korsi is the low, warm table a family sits around in winter; there is one by the fire.',
    tastes: ['kebab', 'mezze', 'garden'], drinks: ['zero'], diets: ['halal', 'vegetarian', 'dairy_free'],
    features: ['kids', 'step_free'], avg: 32, tier: 'casual', stars: [4.8, 1122], dry: true,
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 8 },
    look: { surface: 'tile', plates: ['kebab', 'mezze'], glasses: ['zero'] }, room: 'bistro', mirror: true,
    menu: `To share
      Mast-o-khiar, dried rose | 7 | v h gf nf
      Mirza ghasemi, smoked aubergine | 9 | v h gf df nf
      Sabzi khordan, feta, walnuts | 8 | v h gf
      Charcoal and rice
      Chelo koobideh | 21 | h gf nf
      Joojeh, saffron and lime | 20 | h gf nf
      Lamb shank, dill and broad bean rice | 26 | h gf df nf
      Ghormeh sabzi | 19 | h gf df nf
      Fesenjan, pomegranate and walnut | 22 | h gf df
      Sweet
      Saffron ice cream, pistachio | 7 | v h gf
      Drinks
      Doogh, mint | 4 | v h gf nf
      Pomegranate sharbat | 5 | vg h gf nf
      Tea from the samovar | 4 | vg h gf nf`,
    offers: [{ kind: 'offer', title: 'Tahdig for the table', body: 'The crisp bottom of the rice, on the house for tables of four or more.', days: [0, 6], services: ['dinner'] }],
  },
  {
    id: 'eu_zoutkade', town: 'Amsterdam', name: 'Zoutkade', area: 'Oostelijke Eilanden/Kadijken', at: [52.3719, 4.9217],
    about: 'Oysters, crab and whatever the boats bring. Sit outside and the harbour does the rest.',
    tastes: ['seafood'], drinks: ['wine', 'sparkling', 'beer'], diets: ['gluten_free', 'nut_free'],
    features: ['terrace', 'waterside', 'view', 'step_free', 'dogs'], avg: 46, tier: 'smart', stars: [4.5, 768],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 12 },
    look: { surface: 'marble', plates: ['seafood'], glasses: ['sparkling'] }, room: 'quay', north: 345,
    menu: `Raw
      Zeeland oysters, six | 21 | gf df nf
      Sea bream, cucumber, dill | 16 | gf df nf
      Hot
      Mussels, leek, cider | 23 | gf nf
      Dressed crab, brown toast | 27 | nf
      Turbot for two | 74 | gf nf
      Beetroot, horseradish, rye | 18 | v nf
      Sweet
      Buttermilk, strawberry | 8 | v gf nf
      Drinks
      Crémant | 9 | vg | 12
      Muscadet | 8 | vg | 12
      Tonic, bay leaf | 5 | vg`,
  },
  {
    id: 'eu_groenling', town: 'Amsterdam', name: 'Groenling', area: 'Weesperbuurt/Plantage', at: [52.3663, 4.9126],
    about: 'Vegetables from farms you could cycle to. No meat, and nobody has asked for it back.',
    tastes: ['garden', 'mezze', 'brunch'], drinks: ['wine', 'zero'], diets: ['vegan', 'vegetarian', 'dairy_free', 'gluten_free', 'nut_free'],
    features: ['terrace', 'step_free', 'kids'], avg: 31, tier: 'casual', stars: [4.6, 1034],
    services: [{ ...BREAKFAST, days: [0, 6] }, LUNCH, DINNER], deposit: { mode: 'per_table', amount: 10 },
    look: { surface: 'linen', plates: ['garden'], glasses: ['zero'] }, room: 'bistro', north: 0,
    menu: `Plates
      Tomatoes, cherry, lovage | 12 | vg gf nf
      Grilled hispi, seaweed butter | 14 | v gf nf
      Potato rösti, sauerkraut | 13 | vg gf nf
      Squash, white beans, chilli oil | 17 | vg gf nf
      Barley, mushroom, thyme | 18 | vg nf
      Sweet
      Poached quince, oat cream | 8 | vg nf
      Drinks
      Pét-nat | 8 | vg | 11
      Kombucha of the week | 5 | vg gf nf`,
  },
  {
    id: 'eu_morgenrood', town: 'Amsterdam', name: 'Morgenrood', area: 'Kinkerbuurt', at: [52.3689, 4.8712],
    about: 'Opens with the bakers. Eggs until noon, soup after, and a window seat for people who read.',
    tastes: ['brunch', 'garden'], drinks: ['zero', 'sparkling'], diets: ['vegetarian', 'vegan', 'gluten_free'],
    features: ['dogs', 'kids', 'step_free'], avg: 17, tier: 'casual', stars: [4.3, 2205],
    services: [BREAKFAST, LUNCH, off(DINNER)], deposit: { mode: 'per_table', amount: 5, freeCancelHours: 2, graceMinutes: 20 },
    look: { surface: 'linen', plates: ['brunch'], glasses: ['zero'] }, room: 'bistro', mirror: true,
    menu: `Until noon
      Shakshuka, labneh | 13 | v gf nf
      Buttermilk pancakes, plum | 12 | v nf
      Soft eggs, sourdough | 9 | v nf
      Overnight oats, pear | 8 | vg
      After noon
      Soup and bread | 9 | vg nf
      Grilled cheese, pickles | 11 | v nf
      Drinks
      Flat white | 4 | v gf nf
      Fresh orange | 5 | vg gf nf
      Mimosa | 8 | vg | 7`,
    offers: [{ kind: 'offer', title: 'Early table', body: 'Second coffee free if you sit down before nine.', days: ALWAYS, week: WORKDAYS, services: ['breakfast'] }],
  },
  {
    id: 'eu_stilleuur', town: 'Amsterdam', name: 'Het Stille Uur', area: 'Grachtengordel-West', at: [52.3727, 4.8857],
    about: 'One menu, nine courses, eleven tables. Phones sleep in a drawer. Dinner takes three hours and nobody rushes it.',
    tastes: ['seafood', 'garden', 'steak'], drinks: ['wine', 'sparkling', 'sake'], diets: ['vegetarian', 'gluten_free', 'nut_free'],
    features: ['private_room', 'open_kitchen', 'step_free'], avg: 185, tier: 'fine', stars: [4.9, 412], minAge: 12,
    services: [off(BREAKFAST), off(LUNCH), service('dinner', '18:00', '23:30', '20:30', 0, [2, 3, 4, 5, 6])],
    deposit: { amount: 50, freeCancelHours: 48, graceMinutes: 20 },
    look: { surface: 'velvet', plates: ['seafood'], glasses: ['sparkling'] }, room: 'fine',
    menu: `The menu
      Nine courses | 165 | gf nf
      Nine courses, vegetables only | 155 | v gf nf
      With it
      Wine pairing | 95 | vg | 13
      Garden pairing, no alcohol | 65 | vg
      Before
      Grower champagne | 22 | vg | 12.5`,
    offers: [{ kind: 'event', title: 'Truffle week', body: 'Four of the nine courses built around truffle. Same price.', days: [0, 9], services: ['dinner'] }],
  },
  {
    id: 'eu_kaneelhuis', town: 'Amsterdam', name: 'Kaneelhuis', area: 'Helmersbuurt', at: [52.3633, 4.8727],
    about: 'South Indian cooking with the heat left in. Dosas at lunch, slow curries at night.',
    tastes: ['curry', 'garden', 'mezze'], drinks: ['beer', 'zero', 'wine'], diets: ['vegetarian', 'vegan', 'gluten_free', 'halal'],
    features: ['kids', 'step_free'], avg: 29, tier: 'casual', stars: [4.5, 1467],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { amount: 6 },
    look: { surface: 'copper', plates: ['curry'], glasses: ['beer'] }, room: 'long_room', mirror: true,
    menu: `Lunch
      Masala dosa, coconut chutney | 13 | vg gf h nf
      Idli, sambar | 11 | vg gf h nf
      Curries
      Alleppey prawn curry | 23 | gf df h nf
      Beef fry, black pepper | 22 | gf df h nf
      Jackfruit, mustard seed | 18 | vg gf h nf
      Breads and rice
      Malabar parotta | 5 | vg h nf
      Curd rice | 7 | v gf h nf
      Drinks
      Pale ale | 6 | vg | 5.4
      Mango lassi | 5 | v gf nf`,
  },
  {
    id: 'eu_taquerialuz', town: 'Amsterdam', name: 'Taquería Luz', area: 'Van Lennepbuurt', at: [52.3657, 4.8705],
    about: 'Corn ground here every day. Four tacos is dinner, six is a mistake you will enjoy.',
    tastes: ['tacos', 'mezze'], drinks: ['mojito', 'beer', 'zero'], diets: ['gluten_free', 'dairy_free', 'nut_free', 'vegan'],
    features: ['terrace', 'dogs', 'live_music'], avg: 27, tier: 'casual', stars: [4.4, 984],
    services: [off(BREAKFAST), LUNCH, DINNER], deposit: { mode: 'per_table', amount: 10, freeCancelHours: 4 },
    look: { surface: 'tile', plates: ['tacos'], glasses: ['mojito'] }, room: 'bistro', north: 60,
    menu: `Tacos, two pieces
      Al pastor, pineapple | 10 | gf df nf
      Fish, lime crema | 11 | gf nf
      Mushroom, salsa macha | 9 | vg gf
      Lamb barbacoa | 12 | gf df nf
      To share
      Guacamole, totopos | 9 | vg gf nf
      Esquites | 7 | v gf nf
      Drinks
      Mezcal mojito | 12 | vg | 14
      Agua de jamaica | 4 | vg gf nf`,
  },

  // ── Bars ──────────────────────────────────────────────────────────────────
  {
    id: 'eu_avondrood', town: 'Amsterdam', kind: 'bar', name: 'Avondrood', area: 'Grachtengordel-West', at: [52.3705, 4.8846],
    about: 'Bitter, red and low-lit. Twelve cocktails, all of them variations on staying a little longer.',
    drinks: ['negroni', 'mojito', 'whisky', 'zero'], moods: ['cocktail_lounge', 'quiet'], features: ['step_free'],
    avg: 32, tier: 'smart', stars: [4.7, 1530], services: [EVENING], deposit: { amount: 10, freeCancelHours: 6 },
    look: { surface: 'velvet', plates: [], glasses: ['negroni', 'whisky'] }, room: 'lounge',
    menu: `Bitter
      House negroni, orange oil | 13 | vg | 24
      Boulevardier, cherry wood | 14 | vg | 27
      Bright
      Basil smash | 13 | vg | 18
      Mojito, brown sugar | 12 | vg | 13
      No alcohol
      Red bitter and soda | 8 | vg
      Smoked tea sour | 9 | v
      Small plates
      Salted almonds | 5 | vg gf
      Comté, quince | 11 | v gf nf`,
    offers: [{ kind: 'offer', title: 'First light', body: 'Two house negronis for €20 before 18:30.', days: ALWAYS, week: [0, 1, 2, 3, 4], services: ['late'] }],
  },
  {
    id: 'eu_kurk', town: 'Amsterdam', kind: 'bar', name: 'Kurk', area: 'De Weteringschans', at: [52.3618, 4.8931],
    about: 'Two hundred bottles, forty by the glass, and staff who will talk you out of the expensive one.',
    drinks: ['wine', 'sparkling'], moods: ['wine_bar', 'quiet'], features: ['terrace', 'step_free', 'dogs'],
    avg: 28, tier: 'smart', stars: [4.6, 873], services: [{ ...EVENING, opens: '15:00', closes: '00:00', lastSeating: '22:30' }],
    deposit: { mode: 'per_table', amount: 10 },
    look: { surface: 'walnut', plates: ['mezze'], glasses: ['wine', 'sparkling'] }, room: 'lounge', north: 300, mirror: true,
    menu: `By the glass
      Grüner Veltliner | 7 | vg | 12
      Jura Trousseau | 11 | vg | 12.5
      Barolo, 2017 | 17 | vg | 14
      Crémant d’Alsace | 9 | vg | 12
      Flights
      Three volcanic whites | 18 | vg | 12.5
      With it
      Cheese, five kinds | 17 | v gf nf
      Anchovies, butter, bread | 12 | nf
      Grape juice, unfermented Riesling | 6 | vg gf nf`,
    offers: [{ kind: 'event', title: 'Meet the grower', body: 'Six Jura wines poured by the person who made them. Starts at 19:00.', days: [3, 3], services: ['late'] }],
  },
  {
    id: 'eu_dakzicht', town: 'Amsterdam', kind: 'bar', name: 'Dakzicht', area: 'IJplein/Vogelbuurt', at: [52.3829, 4.9101],
    about: 'Across the water, eleven floors up, blankets on every bench. Come for the last hour of light.',
    drinks: ['mojito', 'negroni', 'sparkling', 'beer', 'zero'], moods: ['rooftop', 'cocktail_lounge'], features: ['terrace', 'view'],
    avg: 34, tier: 'smart', stars: [4.4, 2017], minAge: 21, services: [EVENING], deposit: { amount: 10, graceMinutes: 10 },
    look: { surface: 'copper', plates: [], glasses: ['mojito', 'sparkling'] }, room: 'rooftop', north: 200,
    menu: `Long
      Mint and cucumber mojito | 13 | vg | 12
      Elderflower spritz | 12 | vg | 9
      Paloma, grapefruit salt | 13 | vg | 12
      Short
      White negroni | 14 | vg | 23
      No alcohol
      Cucumber cooler | 8 | vg gf nf
      Snacks
      Padrón peppers | 8 | vg gf nf
      Crisps, crème fraîche, roe | 14 | gf nf`,
  },
  {
    id: 'eu_stillekraan', town: 'Amsterdam', kind: 'bar', name: 'De Stille Kraan', area: 'Burgwallen-Oude Zijde', at: [52.3727, 4.8982],
    about: 'A brown café with twelve taps and no television. The long tables are for sharing.',
    drinks: ['beer', 'whisky'], moods: ['pub', 'quiet'], features: ['dogs'],
    avg: 19, tier: 'casual', stars: [4.5, 1688], services: [{ ...EVENING, opens: '16:00' }],
    deposit: { mode: 'per_table', amount: 5, freeCancelHours: 2 },
    look: { surface: 'oak', plates: [], glasses: ['beer', 'beer'] }, room: 'pub',
    menu: `On tap
      Amsterdam pale ale | 6 | vg | 5.6
      Smoked porter | 6 | vg | 6.2
      Wild ale, sour cherry | 7 | vg | 6
      Hoppy, 0.3% | 5 | vg | 0.3
      Kitchen
      Bitterballen, mustard | 9 | nf
      Old Gouda, apple syrup | 8 | v gf nf`,
  },
  {
    id: 'eu_blauwenoot', town: 'Amsterdam', kind: 'bar', name: 'Blauwe Noot', area: 'De Weteringschans', at: [52.3603, 4.8889],
    about: 'A jazz room with good sight lines. Two sets a night; the front row can read the sheet music.',
    drinks: ['whisky', 'negroni', 'wine', 'beer'], moods: ['live_music', 'cocktail_lounge'], features: ['live_music'],
    avg: 36, tier: 'smart', stars: [4.8, 640], services: [{ ...EVENING, opens: '18:00' }], deposit: { amount: 15 },
    look: { surface: 'walnut', plates: [], glasses: ['whisky', 'negroni'] }, room: 'cabaret',
    menu: `Stirred
      Old fashioned | 14 | vg | 30
      Vieux carré | 15 | vg | 29
      Neat
      Islay, 10 years | 12 | vg | 46
      Rye, bottled in bond | 11 | vg | 50
      Easy
      Red wine, Dão | 7 | vg | 13
      Ginger and lime, no alcohol | 6 | vg gf nf`,
    offers: [{ kind: 'event', title: 'Late trio', body: 'Piano, bass and drums from 21:30. Tables 1 to 4 are closest.', days: ALWAYS, week: [5, 6], services: ['late'] }],
  },
  {
    id: 'eu_nuchter', town: 'Amsterdam', kind: 'bar', name: 'Nuchter', area: 'Kinkerbuurt', at: [52.3672, 4.8688],
    about: 'A proper bar with nothing over 0.5%. All the ceremony, none of the morning after. Open to every age.',
    drinks: ['zero'], moods: ['cocktail_lounge', 'quiet'], features: ['step_free', 'kids'], dry: true,
    avg: 18, tier: 'casual', stars: [4.6, 522], services: [{ ...EVENING, closes: '00:00', lastSeating: '22:00' }],
    deposit: { mode: 'none', amount: 0, freeCancelHours: 1 },
    look: { surface: 'marble', plates: [], glasses: ['zero', 'zero'] }, room: 'lounge', mirror: true,
    menu: `Built
      Bitter orange and soda | 8 | vg gf nf
      Sour, black tea, plum | 9 | v gf nf
      Mint, lime, crushed ice | 8 | vg gf nf
      Poured
      Alcohol-free stout | 6 | vg
      Sparkling jasmine | 9 | vg gf nf`,
  },
];

const REST = [BREAKFAST, LUNCH, DINNER];
const HOURS = { day: [BREAKFAST, LUNCH, off(DINNER)], all_day: REST, dinner: [off(BREAKFAST), LUNCH, DINNER] };

/** Fills a sketch in: the same place always gets the same hours, deposit and menu. */
function finish(k: Sketch): Spec {
  const bar = k.kind === 'bar';
  const rnd = seeded(`${k.id}|terms`);
  const day = k.hours === 'day';
  const services = k.tasting ? [off(BREAKFAST), off(LUNCH), service('dinner', '18:00', '23:30', '20:30', 0, [2, 3, 4, 5, 6])]
    : bar ? [{ ...EVENING, opens: rnd() < 0.5 ? '16:00' : '17:00' }]
      : HOURS[k.hours ?? 'dinner'];
  // Dearer places ask for more, and want to know earlier when somebody is not coming.
  const deposit: Spec['deposit'] = k.tasting ? { amount: Math.round(k.avg / 20) * 5, freeCancelHours: 72, graceMinutes: 20 }
    : k.avg < 25 ? { mode: 'per_table', amount: bar ? 5 : 8, freeCancelHours: 4 }
      : { amount: Math.max(5, Math.round(k.avg / 20) * 5), freeCancelHours: k.avg < 40 ? 12 : 24 };
  const diets: Diet[] = k.tasting ? ['vegetarian', 'gluten_free', 'nut_free'] : [
    'vegetarian', 'nut_free',
    ...(k.tastes?.some((t) => ['garden', 'curry', 'mezze', 'tacos', 'ramen'].includes(t)) || bar ? ['vegan', 'dairy_free'] as const : []),
    ...(k.tastes?.some((t) => ['kebab', 'curry', 'rijsttafel'].includes(t)) ? ['halal'] as const : []),
    ...(rnd() < 0.7 ? ['gluten_free'] as const : []),
  ];
  return {
    ...k, services, deposit, diets, mirror: rnd() < 0.5, minAge: k.tasting ? 12 : 0,
    look: { surface: k.surface, plates: (k.tastes ?? []).slice(0, 1), glasses: k.drinks.slice(0, bar ? 2 : 1) },
    menu: writeMenu(k.id, { tastes: k.tastes ?? [], drinks: k.drinks, avg: k.avg }), offers: k.offer ? [k.offer] : [],
  };
}

/** The sample venues, with offers dated from `today` (the market's own local date). */
export function sampleVenues(today: (marketId: string) => string): Venue[] {
  const market = marketById('nl');
  const { currency } = market;
  const base = today(market.id);
  return [...SPECS, ...SKETCHES.map(finish)].map((s): Venue => {
    const kind = s.kind ?? 'restaurant';
    const by = s.deposit.byService;
    const policy: DepositPolicy = {
      mode: s.deposit.mode ?? 'per_guest',
      amount: fromMajor(s.deposit.amount, currency),
      ...(by ? { byService: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, fromMajor(v, currency)])) } : {}),
      graceMinutes: s.deposit.graceMinutes ?? 15,
      freeCancelHours: s.deposit.freeCancelHours ?? 24,
      refundIfRebooked: s.deposit.refundIfRebooked ?? true,
    };
    const floors = makeFloors(s.room, s.id, s.mirror).map((f) => (s.north === undefined ? f : { ...f, north: s.north }));
    if (s.room === 'fine' && s.tier === 'fine') {
      for (const t of floors[0]!.tables) if (t.shape === 'stool') t.depositOverride = policy.amount * 3;
    }
    return {
      id: s.id, marketId: market.id, kind, name: s.name, area: s.area, town: s.town, about: s.about,
      location: { lat: s.at[0], lng: s.at[1] },
      tastes: s.tastes ?? [], drinks: s.drinks ?? [], moods: s.moods ?? [], diets: s.diets ?? ['vegetarian', 'vegan', 'gluten_free', 'nut_free', 'dairy_free'],
      features: s.features ?? [], averagePerGuest: fromMajor(s.avg, currency), tier: s.tier ?? 'casual',
      ratingSum: Math.round(s.stars[0] * s.stars[1]), ratingCount: s.stars[1],
      minAge: s.minAge ?? 0, servesAlcohol: !s.dry,
      services: s.services ?? [LUNCH, DINNER], deposit: policy, look: s.look, floors,
      menu: menu(s.id, currency, s.menu),
      offers: (s.offers ?? []).map((o, i) => ({
        id: `${s.id}_s${i}`, kind: o.kind, title: o.title, body: o.body, services: o.services,
        from: addDays(base, o.days[0]), to: addDays(base, o.days[1]), ...(o.week ? { days: o.week } : {}),
      })),
      photos: [], sample: true,
    };
  });
}
