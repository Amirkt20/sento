import { DEFAULT_SIZE, FIXTURE_SIZE } from '@sento/core';
import type { FixtureKind, Floor, FloorFixture, FloorTable, JoinedTables, TableFeature, TableShape } from '@sento/core';

// Room templates, in centimetres. New venues start from one of these and drag
// things around; the sample venues use them too.

type TableSpec = [
  label: string, shape: TableShape, x: number, y: number,
  extra?: Partial<Pick<FloorTable, 'w' | 'h' | 'seats' | 'minParty' | 'rot' | 'depositOverride'>> & { features?: TableFeature[] },
];
type FixtureSpec = [kind: FixtureKind, x: number, y: number, w?: number, h?: number, rot?: number];

interface Room {
  name: string;
  outdoor?: boolean;
  width: number;
  height: number;
  tables: TableSpec[];
  /** Which tables go together for a group, and from how many people. */
  joined?: [labels: string[], minParty: number][];
  fixtures: FixtureSpec[];
}

export type TemplateName = 'bistro' | 'long_room' | 'quay' | 'fine' | 'counter' | 'lounge' | 'rooftop' | 'cabaret' | 'pub' | 'blank';

const TERRACE: Room = {
  name: 'Terrace', outdoor: true, width: 760, height: 560,
  fixtures: [
    ['rail', 380, 555, 760, 10], ['rail', 5, 280, 560, 10, 90], ['rail', 755, 280, 560, 10, 90],
    ['door', 380, 0, 140], ['plant', 45, 45], ['plant', 715, 45], ['plant', 45, 505], ['plant', 715, 505], ['plant', 380, 280],
  ],
  tables: [
    ['T1', 'square', 160, 130], ['T2', 'square', 380, 130], ['T3', 'square', 600, 130],
    ['T4', 'round', 185, 290], ['T5', 'round', 575, 290],
    ['T6', 'round', 240, 455], ['T7', 'round', 520, 455],
  ],
  joined: [[['T1', 'T2', 'T3'], 5], [['T6', 'T7'], 5]],
};

/** The same, with the water where the street would be. */
const QUAY: Room = {
  name: 'By the water', outdoor: true, width: 820, height: 600,
  fixtures: [
    ['water', 410, 565, 820, 70], ['rail', 5, 265, 530, 10, 90], ['rail', 815, 265, 530, 10, 90],
    ['door', 410, 0, 140], ['plant', 45, 45], ['plant', 775, 45], ['plant', 410, 265],
  ],
  tables: [
    ['T1', 'square', 165, 125], ['T2', 'square', 655, 125],
    ['T3', 'round', 190, 285], ['T4', 'round', 630, 285],
    ['T5', 'square', 130, 450, { features: ['view'] }], ['T6', 'square', 315, 450, { features: ['view'] }],
    ['T7', 'square', 505, 450, { features: ['view'] }], ['T8', 'square', 690, 450, { features: ['view'] }],
  ],
  joined: [[['T5', 'T6', 'T7', 'T8'], 5]],
};

const ROOMS: Record<TemplateName, Room[]> = {
  bistro: [{
    name: 'Main room', width: 800, height: 1060,
    fixtures: [
      ['window', 190, 0, 230], ['window', 465, 0, 190], ['door', 690, 0, 110],
      ['bar', 742, 480, 320, 60, 90], ['kitchen', 595, 1005, 390, 110], ['wc', 310, 1000, 140, 120],
      ['plant', 45, 245], ['plant', 755, 235], ['plant', 45, 570],
    ],
    tables: [
      ['1', 'square', 118, 130], ['2', 'square', 298, 130], ['3', 'square', 478, 130],
      ['4', 'round', 165, 330], ['5', 'round', 385, 330], ['6', 'round', 585, 330],
      ['7', 'rect', 275, 540, { w: 190 }], ['8', 'round', 535, 540, { w: 72, h: 72, seats: 2, minParty: 1 }],
      ['9', 'booth', 92, 720, { rot: 270 }], ['10', 'booth', 92, 938, { rot: 270 }],
      ['11', 'round', 340, 745], ['12', 'round', 565, 755, { w: 125, h: 125, seats: 6, minParty: 4 }],
    ],
    joined: [[['4', '5'], 7], [['11', '12'], 8]],
  }],
  long_room: [{
    name: 'Main room', width: 760, height: 1100,
    fixtures: [
      ['window', 0, 190, 190, 14, 90], ['window', 0, 430, 190, 14, 90], ['window', 0, 670, 190, 14, 90],
      ['door', 640, 0, 110], ['bar', 702, 610, 360, 60, 90], ['kitchen', 380, 1045, 520, 110], ['plant', 50, 860], ['plant', 712, 330],
    ],
    tables: [
      ['1', 'square', 92, 175, { rot: 90 }], ['2', 'square', 92, 375, { rot: 90 }],
      ['3', 'square', 92, 575, { rot: 90 }], ['4', 'square', 92, 765, { rot: 90 }],
      ['5', 'rect', 300, 165, { w: 200 }], ['6', 'round', 530, 185],
      ['7', 'rect', 300, 385, { w: 200 }], ['8', 'round', 530, 400],
      ['9', 'round', 300, 605], ['10', 'round', 520, 620, { w: 72, h: 72, seats: 2, minParty: 1 }],
      ['11', 'round', 300, 830], ['12', 'booth', 530, 850],
    ],
    joined: [[['5', '7'], 7], [['6', '8'], 7]],
  }, TERRACE],
  quay: [],
  fine: [{
    name: 'Dining room', width: 820, height: 1010,
    fixtures: [
      ['kitchen', 410, 60, 470, 120], ['bar', 410, 148, 470, 36],
      ['window', 0, 430, 230, 14, 90], ['window', 0, 690, 230, 14, 90], ['window', 175, 1010, 190], ['window', 645, 1010, 190],
      ['door', 820, 250, 110, 14, 90], ['fire', 785, 560, 130, 50, 90], ['plant', 60, 60], ['plant', 760, 60], ['plant', 410, 545],
    ],
    tables: [
      ['C1', 'stool', 275, 205, { seats: 2 }], ['C2', 'stool', 410, 205, { seats: 2 }], ['C3', 'stool', 545, 205, { seats: 2 }],
      ['1', 'round', 170, 390, { w: 110, h: 110 }], ['2', 'round', 410, 390, { w: 110, h: 110 }], ['3', 'round', 650, 390, { w: 110, h: 110 }],
      ['4', 'round', 170, 640, { w: 110, h: 110 }], ['5', 'round', 410, 680, { w: 80, h: 80, seats: 2, minParty: 1 }], ['6', 'round', 630, 660, { w: 110, h: 110 }],
      ['7', 'square', 130, 890, { w: 80, h: 80 }], ['8', 'rect', 410, 885, { w: 260, h: 95, seats: 8, minParty: 5, features: ['private'] }],
      ['9', 'square', 695, 890, { w: 80, h: 80 }],
    ],
  }],
  counter: [{
    name: 'Counter and room', width: 760, height: 960,
    fixtures: [
      ['kitchen', 390, 65, 470, 110], ['bar', 390, 185, 470, 60], ['wc', 700, 70, 110, 130],
      ['window', 200, 960, 240], ['window', 465, 960, 180], ['door', 665, 960, 110], ['plant', 45, 200], ['plant', 715, 330],
    ],
    tables: [
      ['C1', 'stool', 220, 252, { seats: 2 }], ['C2', 'stool', 350, 252, { seats: 2 }],
      ['C3', 'stool', 480, 252, { seats: 2 }], ['C4', 'stool', 585, 252],
      ['1', 'booth', 92, 455, { rot: 270 }], ['2', 'booth', 92, 672, { rot: 270 }],
      ['3', 'square', 300, 440], ['4', 'square', 480, 440], ['5', 'square', 655, 480, { rot: 90 }],
      ['6', 'round', 330, 635], ['7', 'round', 555, 660],
      ['8', 'square', 200, 860], ['9', 'square', 460, 860],
    ],
    joined: [[['6', '7'], 5]],
  }],
  lounge: [{
    name: 'Lounge', width: 780, height: 1040,
    fixtures: [
      ['bar', 390, 110, 470, 70], ['door', 70, 0, 110], ['wc', 712, 70, 120, 130],
      ['window', 270, 1040, 260], ['window', 560, 1040, 200], ['stage', 655, 935, 170, 120], ['plant', 45, 250], ['plant', 735, 250], ['fire', 390, 545, 110, 50],
    ],
    tables: [
      ['B1', 'stool', 220, 190, { seats: 2 }], ['B2', 'stool', 350, 190, { seats: 2 }],
      ['B3', 'stool', 480, 190, { seats: 2 }], ['B4', 'stool', 585, 190],
      ['1', 'booth', 92, 420, { rot: 270 }], ['2', 'booth', 92, 635, { rot: 270 }], ['3', 'booth', 92, 850, { rot: 270 }],
      ['4', 'booth', 688, 420, { rot: 90 }], ['5', 'booth', 688, 635, { rot: 90 }],
      ['6', 'round', 390, 385, { w: 74, h: 74, seats: 3 }], ['7', 'round', 290, 720, { w: 74, h: 74, seats: 3 }], ['8', 'round', 500, 720, { w: 74, h: 74, seats: 3 }],
      ['9', 'round', 370, 905, { w: 120, h: 120, seats: 6, minParty: 4 }],
    ],
    joined: [[['7', '8', '9'], 7]],
  }],
  rooftop: [{
    name: 'Roof deck', outdoor: true, width: 880, height: 960,
    fixtures: [
      ['bar', 480, 80, 400, 64], ['stairs', 95, 115, 130, 190],
      ['rail', 5, 480, 960, 10, 90], ['rail', 875, 480, 960, 10, 90], ['rail', 440, 955, 880, 10],
      ['fire', 440, 480, 120, 60], ['plant', 60, 265], ['plant', 820, 60], ['plant', 60, 905], ['plant', 820, 905], ['plant', 820, 240],
    ],
    tables: [
      ['B1', 'stool', 350, 155, { seats: 2 }], ['B2', 'stool', 480, 155, { seats: 2 }], ['B3', 'stool', 610, 155, { seats: 2 }],
      ['1', 'booth', 100, 420, { rot: 270, features: ['view', 'outdoor'] }], ['2', 'booth', 100, 640, { rot: 270, features: ['view', 'outdoor'] }],
      ['3', 'booth', 780, 420, { rot: 90, features: ['view', 'outdoor'] }], ['4', 'booth', 780, 640, { rot: 90, features: ['view', 'outdoor'] }],
      ['5', 'round', 320, 330], ['6', 'round', 560, 330], ['7', 'round', 320, 630], ['8', 'round', 560, 630],
      ['9', 'square', 200, 850, { features: ['view', 'outdoor'] }], ['10', 'square', 380, 850, { features: ['view', 'outdoor'] }],
      ['11', 'square', 560, 850, { features: ['view', 'outdoor'] }], ['12', 'square', 730, 850, { features: ['view', 'outdoor'] }],
    ],
    joined: [[['5', '6'], 5], [['7', '8'], 5], [['9', '10', '11', '12'], 5]],
  }],
  cabaret: [{
    name: 'Club room', width: 820, height: 1040,
    fixtures: [
      ['stage', 410, 85, 380, 160], ['bar', 410, 985, 430, 60], ['door', 745, 1040, 110], ['wc', 75, 975, 130, 120],
      ['plant', 60, 60], ['plant', 760, 60],
    ],
    tables: [
      ['1', 'round', 165, 275, { w: 72, h: 72, seats: 2, minParty: 1 }], ['2', 'round', 330, 255, { w: 72, h: 72, seats: 2, minParty: 1 }],
      ['3', 'round', 495, 255, { w: 72, h: 72, seats: 2, minParty: 1 }], ['4', 'round', 660, 275, { w: 72, h: 72, seats: 2, minParty: 1 }],
      ['5', 'round', 250, 420, { w: 74, h: 74, seats: 3 }], ['6', 'round', 410, 435, { w: 74, h: 74, seats: 3 }], ['7', 'round', 570, 420, { w: 74, h: 74, seats: 3 }],
      ['8', 'booth', 92, 540, { rot: 270 }], ['9', 'booth', 728, 540, { rot: 90 }],
      ['10', 'round', 300, 620], ['11', 'round', 520, 620],
      ['12', 'booth', 92, 770, { rot: 270 }], ['13', 'booth', 728, 770, { rot: 90 }],
      ['B1', 'stool', 275, 905, { seats: 2 }], ['B2', 'stool', 410, 905, { seats: 2 }], ['B3', 'stool', 545, 905, { seats: 2 }],
    ],
    joined: [[['5', '6', '7'], 5], [['10', '11'], 5]],
  }],
  pub: [{
    name: 'Taproom', width: 800, height: 1000,
    fixtures: [
      ['bar', 60, 440, 480, 70, 90], ['door', 110, 0, 110], ['window', 340, 0, 230], ['window', 630, 0, 200],
      ['fire', 420, 975, 150, 50], ['wc', 730, 935, 130, 120], ['plant', 755, 848], ['stairs', 80, 900, 120, 170],
    ],
    tables: [
      ['B1', 'stool', 138, 290, { seats: 2, rot: 90 }], ['B2', 'stool', 138, 430, { seats: 2, rot: 90 }], ['B3', 'stool', 138, 570, { seats: 2, rot: 90 }],
      ['1', 'square', 330, 125], ['2', 'square', 550, 125],
      ['3', 'rect', 370, 340, { w: 220, seats: 8, minParty: 3 }], ['4', 'rect', 370, 560, { w: 220, seats: 8, minParty: 3 }],
      ['5', 'booth', 708, 290, { rot: 90 }], ['6', 'booth', 708, 506, { rot: 90 }], ['7', 'booth', 708, 722, { rot: 90 }],
      ['8', 'round', 290, 800], ['9', 'round', 520, 800],
    ],
    joined: [[['3', '4'], 9]],
  }],
  blank: [{ name: 'Main room', width: 800, height: 900, fixtures: [['door', 400, 0, 110]], tables: [['1', 'round', 250, 300]] }],
};

ROOMS.quay = [ROOMS.long_room[0]!, QUAY];

function derivedFeatures(room: Room, shape: TableShape, x: number, y: number, given: TableFeature[] = []): TableFeature[] {
  const out = new Set(given);
  if (room.outdoor) out.add('outdoor');
  if (shape === 'booth') out.add('booth');
  if (shape === 'stool') out.add('counter');
  // Fixed benches and bar stools are the two things a wheelchair cannot get up to.
  else if (shape !== 'booth') out.add('step_free');
  const nearWindow = room.fixtures.some(([kind, fx, fy, w = 160, , rot = 0]) => {
    if (kind !== 'window') return false;
    const [dx, dy] = rot % 180 === 0 ? [Math.abs(x - fx) - w / 2, Math.abs(y - fy)] : [Math.abs(x - fx), Math.abs(y - fy) - w / 2];
    return Math.max(dx, 0) < 40 && Math.max(dy, 0) < 170 && Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) < 170;
  });
  if (nearWindow) out.add('window');
  return [...out];
}

/** Build a floor plan from a template. `mirror` flips it left to right, so two venues need not look alike. */
export function makeFloors(template: TemplateName, idPrefix: string, mirror = false): Floor[] {
  return ROOMS[template].map((room, i) => {
    const fx = (x: number) => (mirror ? room.width - x : x);
    const fr = (r: number) => (mirror ? (360 - r) % 360 : r);
    const fixtures: FloorFixture[] = room.fixtures.map(([kind, x, y, w, h, rot = 0], n) => ({
      id: `${idPrefix}_x${i}${n}`, kind, x: fx(x), y, w: w ?? FIXTURE_SIZE[kind].w, h: h ?? FIXTURE_SIZE[kind].h, rot: fr(rot),
    }));
    const tables: FloorTable[] = room.tables.map(([label, shape, x, y, extra = {}]) => {
      const { features, ...size } = extra;
      return {
        id: `${idPrefix}_t${label}`, label, shape, x: fx(x), y, rot: fr(extra.rot ?? 0), bookable: true,
        ...DEFAULT_SIZE[shape],
        ...(shape === 'booth' ? { minParty: 2 } : {}),
        ...size,
        ...(extra.rot === undefined ? {} : { rot: fr(extra.rot) }),
        features: derivedFeatures(room, shape, x, y, features),
        depositOverride: extra.depositOverride ?? null,
      };
    });
    const joined: JoinedTables[] | undefined = room.joined?.map(([labels, minParty]) => {
      const parts = tables.filter((t) => labels.includes(t.label));
      return { id: `${idPrefix}_j${labels.join('-')}`, tables: parts.map((t) => t.id), seats: parts.reduce((n, t) => n + t.seats, 0), minParty };
    });
    return { id: `${idPrefix}_f${i}`, name: room.name, outdoor: room.outdoor ?? false, width: room.width, height: room.height, tables, ...(joined ? { joined } : {}), fixtures };
  });
}

export const TEMPLATES: { name: TemplateName; kind: 'restaurant' | 'bar' | 'both' }[] = [
  { name: 'bistro', kind: 'restaurant' }, { name: 'long_room', kind: 'restaurant' }, { name: 'quay', kind: 'restaurant' }, { name: 'fine', kind: 'restaurant' },
  { name: 'counter', kind: 'restaurant' }, { name: 'lounge', kind: 'bar' }, { name: 'rooftop', kind: 'bar' },
  { name: 'cabaret', kind: 'bar' }, { name: 'pub', kind: 'bar' }, { name: 'blank', kind: 'both' },
];
