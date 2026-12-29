#!/usr/bin/env python3
"""Draws the map of the Netherlands from open data. Run it again to update the map:

  mkdir geo && cd geo
  git clone --depth 1 -b gh-pages https://github.com/cartomap/nl cartomap          # borders 2026: CBS and Kadaster, CC BY 4.0
  git clone --depth 1 https://github.com/nvkelso/natural-earth-vector ne           # rivers, motorways, built-up areas: public domain
  git clone --depth 1 https://github.com/bobdenotter/4pp 4pp                       # postcodes and towns: MIT
  git clone --depth 1 -b gh-pages https://github.com/anvaka/index-large-cities roads   # streets: OpenStreetMap, ODbL
  python3 path/to/make-maps.py .

Writes apps/web/public/map:
  country.json          provinces, municipalities, water, motorways, towns to label
  places.json           every town and postcode, for the search box
  areas-<province>.json neighbourhoods, loaded when somebody zooms in
  streets-<town>.json   streets of the larger cities
"""
import csv, json, math, os, re, struct, sys
from collections import defaultdict

SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'map')
BOX = (3.0, 50.55, 7.55, 53.75)  # west, south, east, north
K = math.cos(math.radians(52.2))  # a degree of longitude is this much shorter than one of latitude

PROVINCES = {  # name in the source: (code, name in English)
    'Groningen': ('GR', 'Groningen'), 'Fryslân': ('FR', 'Friesland'), 'Friesland': ('FR', 'Friesland'), 'Drenthe': ('DR', 'Drenthe'),
    'Overijssel': ('OV', 'Overijssel'), 'Flevoland': ('FL', 'Flevoland'), 'Gelderland': ('GE', 'Gelderland'), 'Utrecht': ('UT', 'Utrecht'),
    'Noord-Holland': ('NH', 'North Holland'), 'Zuid-Holland': ('ZH', 'South Holland'), 'Zeeland': ('ZE', 'Zeeland'),
    'Noord-Brabant': ('NB', 'North Brabant'), 'Limburg': ('LI', 'Limburg'),
}
ENGLISH = {'Den Haag': 'The Hague', "'s-Gravenhage": 'The Hague', "'s-Hertogenbosch": 'Den Bosch', 'Den Bosch': 'Den Bosch', 'Hoek van Holland': 'Hook of Holland'}
ALSO = {'The Hague': 'Den Haag', 'Den Bosch': "'s-Hertogenbosch", 'Hook of Holland': 'Hoek van Holland'}
# Where people mean when they say the name of the town. The first postcode is close for the others.
CENTRES = {
    'Amsterdam': (52.3731, 4.8926), 'Rotterdam': (51.9225, 4.4792), 'The Hague': (52.0786, 4.3125), 'Utrecht': (52.0907, 5.1214), 'Eindhoven': (51.4393, 5.4786),
    'Groningen': (53.2194, 6.5665), 'Tilburg': (51.5606, 5.0919), 'Almere': (52.3717, 5.2192), 'Breda': (51.5880, 4.7760), 'Nijmegen': (51.8480, 5.8650),
    'Apeldoorn': (52.2112, 5.9699), 'Haarlem': (52.3813, 4.6367), 'Arnhem': (51.9804, 5.9120), 'Enschede': (52.2200, 6.8940), 'Amersfoort': (52.1550, 5.3870),
    'Zaandam': (52.4389, 4.8159), 'Den Bosch': (51.6890, 5.3037), 'Zwolle': (52.5120, 6.0930), 'Zoetermeer': (52.0610, 4.4940), 'Leiden': (52.1580, 4.4930),
    'Leeuwarden': (53.2012, 5.7990), 'Maastricht': (50.8497, 5.6880), 'Dordrecht': (51.8140, 4.6680), 'Ede': (52.0400, 5.6660), 'Alphen aan den Rijn': (52.1290, 4.6570),
    'Alkmaar': (52.6320, 4.7480), 'Emmen': (52.7860, 6.8970), 'Delft': (52.0116, 4.3571), 'Venlo': (51.3700, 6.1720), 'Deventer': (52.2510, 6.1600), 'Sittard': (51.0000, 5.8700),
    'Helmond': (51.4810, 5.6550), 'Oss': (51.7650, 5.5180), 'Amstelveen': (52.3030, 4.8580), 'Hilversum': (52.2240, 5.1760), 'Heerlen': (50.8880, 5.9790),
    'Middelburg': (51.4990, 3.6110), 'Vlissingen': (51.4430, 3.5730), 'Assen': (52.9930, 6.5620), 'Lelystad': (52.5080, 5.4740), 'Den Helder': (52.9560, 4.7600),
    'Hoorn': (52.6420, 5.0600), 'Gouda': (52.0110, 4.7110), 'Roermond': (51.1940, 5.9870), 'Valkenburg': (50.8650, 5.8320), 'Zutphen': (52.1390, 6.1960),
    'Den Burg': (53.0540, 4.7980), 'Domburg': (51.5630, 3.4960), 'Bergen op Zoom': (51.4950, 4.2870), 'Roosendaal': (51.5300, 4.4650), 'Weert': (51.2510, 5.7060),
}


def features(path):
    with open(os.path.join(SRC, path), encoding='utf-8') as f:
        return [x for x in json.load(f)['features'] if x['geometry'] and x['geometry']['coordinates']]


def rings(g):
    """The outer ring of every part. Holes are left out: at this scale they are other shapes drawn on top."""
    parts = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    return [[tuple(q[:2]) for q in p[0]] for p in parts if p and p[0]]


def lines(g):
    parts = g['coordinates'] if g['type'] == 'MultiLineString' else [g['coordinates']]
    return [[tuple(q[:2]) for q in p] for p in parts if p]


def simplify(pts, metres):
    """Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    tol = metres / 111_320
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = (bx - ax) * K, by - ay
        n = math.hypot(dx, dy)
        far, at = 0.0, -1
        for i in range(a + 1, b):
            px, py = (pts[i][0] - ax) * K, pts[i][1] - ay
            d = abs(px * dy - py * dx) / n if n else math.hypot(px, py)
            if d > far:
                far, at = d, i
        if far > tol:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [p for p, k in zip(pts, keep) if k]


def clip(ring, box):
    """Sutherland-Hodgman against a rectangle."""
    w, s, e, n = box
    for axis, edge, low in ((0, w, True), (0, e, False), (1, s, True), (1, n, False)):
        out = []
        for i, q in enumerate(ring):
            p = ring[i - 1]
            pin, qin = (p[axis] >= edge) == low or p[axis] == edge, (q[axis] >= edge) == low or q[axis] == edge
            if pin != qin:
                t = (edge - p[axis]) / (q[axis] - p[axis])
                out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
            if qin:
                out.append(q)
        ring = out
        if not ring:
            break
    return ring


def inside_box(pts, box=BOX):
    """The stretches of a line that lie in the box."""
    out, cur = [], []
    for q in pts:
        if box[0] <= q[0] <= box[2] and box[1] <= q[1] <= box[3]:
            cur.append(q)
        elif cur:
            out.append(cur)
            cur = []
    return [x for x in out + [cur] if len(x) > 1]


def encode(pts):
    """Google's encoded polyline, five decimals: about a metre."""
    out, la, lo = [], 0, 0
    for lng, lat in pts:
        a, o = round(lat * 1e5), round(lng * 1e5)
        for d in (a - la, o - lo):
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1f)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        la, lo = a, o
    return ''.join(out)


def within(ring, x, y):
    hit = False
    for i, (bx, by) in enumerate(ring):
        ax, ay = ring[i - 1]
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            hit = not hit
    return hit


def middle(ring):
    a = cx = cy = 0.0
    for i, (x1, y1) in enumerate(ring):
        x0, y0 = ring[i - 1]
        c = x0 * y1 - x1 * y0
        a, cx, cy = a + c, cx + (x0 + x1) * c, cy + (y0 + y1) * c
    if abs(a) < 1e-12:
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return cx / (3 * a), cy / (3 * a)


def area(ring):
    return abs(sum(ring[i - 1][0] * y - x * ring[i - 1][1] for i, (x, y) in enumerate(ring))) / 2


def write(name, data):
    path = os.path.join(OUT, name)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    return os.path.getsize(path)


# ── Provinces and municipalities ──────────────────────────────────────────────
provinces = []
for x in features('cartomap/wgs84/provincie_2026.geojson'):
    code, name = PROVINCES[x['properties']['statnaam']]
    provinces.append({'code': code, 'name': name, 'rings': rings(x['geometry'])})
gemeenten = []
for x in features('cartomap/wgs84/gemeente_2026.geojson'):
    rs = rings(x['geometry'])
    c = middle(max(rs, key=area))
    home = next((p['code'] for p in provinces if any(within(r, *c) for r in p['rings'])), None)
    if home is None:  # an island, or a middle that lies in the water
        home = min(provinces, key=lambda p: min(math.dist(c, q) for r in p['rings'] for q in r))['code']
    gemeenten.append({'gm': x['properties']['statcode'], 'name': ENGLISH.get(x['properties']['statnaam'], x['properties']['statnaam']), 'province': home, 'rings': rs})
province_of = {g['gm']: g['province'] for g in gemeenten}


# ── Towns and postcodes ───────────────────────────────────────────────────────
def clean(town):
    town = re.sub(r'\s*\(.*?\)|\s+(gem\.|gemeente)\s.*$', '', town).strip()
    return ENGLISH.get(town, town)


rows = []
with open(os.path.join(SRC, '4pp/4pp.csv'), encoding='utf-8') as f:
    for r in csv.DictReader(f):
        if r['soort'] != 'Adres' or not r['latitude']:
            continue
        lng, lat = float(r['longitude']), float(r['latitude'])
        code = PROVINCES[r['provincie']][0]
        rows.append((int(r['postcode']), clean(r['woonplaats']), code, lng, lat))
shape = {p['code']: p['rings'] for p in provinces}


def fits(code, lng, lat):
    return any(within(r, lng, lat) for r in shape[code]) or min(math.hypot((q[0] - lng) * K, q[1] - lat) for r in shape[code] for q in r) < 0.04


good = [r for r in rows if fits(r[2], r[3], r[4])]
by_town = defaultdict(list)
for pc, town, code, lng, lat in good:
    by_town[(town, code)].append((pc, lng, lat))
# A postcode that lies far from all others of its town was placed wrongly in the source.
for key, list_ in by_town.items():
    if len(list_) > 3:
        mx, my = sorted(p[1] for p in list_)[len(list_) // 2], sorted(p[2] for p in list_)[len(list_) // 2]
        by_town[key] = [p for p in list_ if math.hypot((p[1] - mx) * K, p[2] - my) < 0.16]
towns = []
for (town, code), list_ in by_town.items():
    list_.sort()
    big = town in CENTRES and (len(list_) > 2 or town in ('Valkenburg', 'Domburg', 'Den Burg'))
    if town == 'Valkenburg' and code != 'LI':
        big = False
    lat, lng = CENTRES[town] if big else (list_[0][2], list_[0][1])
    towns.append({'name': town, 'province': code, 'lat': round(lat, 4), 'lng': round(lng, 4), 'size': len(list_), 'codes': list_})
towns.sort(key=lambda t: (-t['size'], t['name']))
places = {
    'provinces': {code: name for code, name in PROVINCES.values()},
    'also': ALSO,
    # name, province, latitude, longitude, number of postcodes (a stand-in for how big it is)
    'towns': [[t['name'], t['province'], t['lat'], t['lng'], t['size']] for t in towns],
    # postcode, row of its town, latitude, longitude
    'postcodes': sorted([pc, i, round(lat, 4), round(lng, 4)] for i, t in enumerate(towns) for pc, lng, lat in t['codes']),
}
print('towns', len(towns), 'postcodes', len(places['postcodes']), 'dropped', len(rows) - len(places['postcodes']), [t['name'] for t in towns[:12]])

# ── The whole country ─────────────────────────────────────────────────────────
near_nl = (3.0, 50.6, 7.45, 53.75)
urban = []
for x in features('ne/geojson/ne_10m_urban_areas.geojson'):
    for r in rings(x['geometry']):
        c = middle(r)
        if any(within(q, *c) for p in provinces for q in p['rings']):
            urban.append(encode(simplify(r, 120)))
roads = []
for x in features('ne/geojson/ne_10m_roads.geojson'):
    if 'erry' in (x['properties'].get('type') or '') or 'erry' in (x['properties'].get('featurecla') or ''):
        continue
    for l in lines(x['geometry']):
        for part in inside_box(l, near_nl):
            roads.append(encode(simplify(part, 120)))
rivers = []
for f in ('rivers_lake_centerlines', 'rivers_europe'):
    for x in features(f'ne/geojson/ne_10m_{f}.geojson'):
        for l in lines(x['geometry']):
            for part in inside_box(l, near_nl):
                rivers.append(encode(simplify(part, 60)))
lakes = []
for f in ('lakes', 'lakes_europe'):
    for x in features(f'ne/geojson/ne_10m_{f}.geojson'):
        for r in rings(x['geometry']):
            c = middle(r)
            if near_nl[0] < c[0] < near_nl[2] and near_nl[1] < c[1] < near_nl[3]:
                lakes.append(encode(r))
neighbours = []
for x in features('ne/geojson/ne_10m_admin_0_countries.geojson'):
    if x['properties']['NAME'] in ('Belgium', 'Germany', 'France', 'Luxembourg'):
        for r in rings(x['geometry']):
            c = clip(r, (1.5, 49.6, 9.0, 54.6))
            if len(c) > 3:
                neighbours.append(encode(simplify(c, 400)))
country = {
    'provinces': [{'name': p['name'], 'at': [round(v, 3) for v in middle(max(p['rings'], key=area))][::-1], 'rings': [encode(r) for r in p['rings']]} for p in provinces],
    'municipalities': [{'name': g['name'], 'province': g['province'], 'rings': [encode(r) for r in g['rings']]} for g in gemeenten],
    'neighbours': neighbours, 'urban': urban, 'lakes': lakes, 'rivers': rivers, 'motorways': roads,
}

# ── Neighbourhoods, one file for each province ────────────────────────────────
DULL = re.compile(r'^(verspreide huizen|buitengebied|bedrijventerrein|industrie|overig|kern|wijk \d|buurt \d|centrum$|landelijk gebied)', re.I)
areas = defaultdict(list)
for x in features('cartomap/wgs84/buurt_2026.geojson'):
    p = x['properties']
    name = re.sub(r'\s+', ' ', p['statnaam']).strip()
    areas[province_of[p['gm_code']]].append([name, [encode(r) for r in rings(x['geometry'])]])


# ── Streets ───────────────────────────────────────────────────────────────────
def varint(b, i):
    r = s = 0
    while True:
        c = b[i]
        i += 1
        r |= (c & 127) << s
        if c < 128:
            return r, i
        s += 7


def fields(b):
    i, n = 0, len(b)
    while i < n:
        k, i = varint(b, i)
        f, w = k >> 3, k & 7
        if w == 0:
            v, i = varint(b, i)
        elif w == 2:
            l, i = varint(b, i)
            v = b[i:i + l]
            i += l
        elif w == 5:
            v = b[i:i + 4]
            i += 4
        else:
            raise ValueError(f'wire type {w}')
        yield f, v


def read_streets(path):
    b = memoryview(open(path, 'rb').read())
    nodes, ways = {}, []
    for f, v in fields(b):
        if f == 5:
            d = dict(fields(v))
            nodes[d[1]] = (struct.unpack('<f', d[3])[0], struct.unpack('<f', d[2])[0])
        elif f == 6:
            w = []
            for _, x in fields(v):
                j = 0
                while j < len(x):
                    r, j = varint(x, j)
                    w.append(r)
            ways.append(w)
    return nodes, ways


def strokes(nodes, ways):
    """Joins street pieces that run on in the same direction. A long one is a main road, whatever it is called."""
    ends = defaultdict(list)
    uses = defaultdict(int)
    for w in ways:
        for n in w:
            uses[n] += 1
    pieces = []
    for w in ways:  # cut at every junction
        start = 0
        for i in range(1, len(w)):
            if i == len(w) - 1 or uses[w[i]] > 1:
                if w[start] != w[i] or i - start > 1:
                    pieces.append(w[start:i + 1])
                start = i
    for i, p in enumerate(pieces):
        ends[p[0]].append((i, 0))
        ends[p[-1]].append((i, 1))

    def heading(i, side):
        p = pieces[i]
        a, b = (p[0], p[1]) if side == 0 else (p[-1], p[-2])
        (ax, ay), (bx, by) = nodes[a], nodes[b]
        return math.atan2(by - ay, (bx - ax) * K)

    joined = {}
    for n, here in ends.items():
        pairs = []
        for x in range(len(here)):
            for y in range(x + 1, len(here)):
                if here[x][0] == here[y][0]:
                    continue
                turn = abs(abs(math.remainder(heading(*here[x]) - heading(*here[y]), 2 * math.pi)) - math.pi)
                if turn < 0.6:
                    pairs.append((turn, here[x], here[y]))
        taken = set()
        for _, a, b in sorted(pairs):
            if a not in taken and b not in taken:
                taken |= {a, b}
                joined[a], joined[b] = b, a
    done, out = set(), []
    for i in range(len(pieces)):
        if i in done:
            continue
        # walk back to one end, then forward
        at, side, seen = i, 0, {i}
        while (at, side) in joined:
            nxt, s = joined[(at, side)]
            if nxt in seen:
                break
            at, side = nxt, 1 - s
            seen.add(at)
        line, cur, enter = [], at, side
        while True:
            done.add(cur)
            p = pieces[cur] if enter == 0 else pieces[cur][::-1]
            line += p if not line else p[1:]
            nxt = joined.get((cur, 1 - enter))
            if not nxt or nxt[0] in done:
                break
            cur, enter = nxt
        out.append([nodes[n] for n in line])
    return out


def length(l):
    return sum(math.hypot((b[0] - a[0]) * K, b[1] - a[1]) for a, b in zip(l, l[1:])) * 111_320


FILES = {
    'alphen-aan-den-rijn': 3600443831, 'haarlem': 3602712154, 'almere': 3600272917, 'rotterdam': 3601411101, 'leeuwarden': 3600162081, 'leiden': 3600295092,
    'arnhem': 3600272939, 'amsterdam': 3600271110, 'zwolle': 3601433721, 'venlo': 3600405106, 'alkmaar': 3600337391, 'the-hague': 3600192737, 'nijmegen': 3601200994,
    'geleen': 3601421667, 'delft': 3600271202, 'apeldoorn': 3600417457, 'amersfoort': 3600144642, 'breda': 3600297129, 'groningen': 3600409863, 'emmen': 3600413536,
    'zoetermeer': 3600295091, 'den-bosch': 3600162798, 'tilburg': 3600299231, 'eindhoven': 3600296014, 'ede': 3600418760, 'haarlemmermeer': 3600443890,
    'zaanstad': 3600337720, 'enschede': 3601380244, 'maastricht': 3602078292, 'dordrecht': 3600272914, 'utrecht': 3601433619, 'westland': 3600324389,
}

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    total = 0
    street_index = []
    for town, area_id in FILES.items():
        nodes, ways = read_streets(os.path.join(SRC, f'roads/data/{area_id}.pbf'))
        all_ = sorted(((length(l), l) for l in strokes(nodes, ways)), key=lambda x: -x[0])
        all_ = [(m, l) for m, l in all_ if m > 45]  # driveways and the like
        sum_ = sum(m for m, _ in all_)
        main, side, small, run = [], [], [], 0
        for m, l in all_:
            (main if run < 0.16 * sum_ else side if run < 0.45 * sum_ else small).append(encode(simplify(l, 3)))
            run += m
        xs, ys = [n[0] for n in nodes.values()], [n[1] for n in nodes.values()]
        box = [round(v, 4) for v in (min(ys), min(xs), max(ys), max(xs))]
        street_index.append([town, *box])
        size = write(f'streets-{town}.json', {'main': main, 'side': side, 'small': small})
        total += size
        print(f'{town:20} {len(ways):6} ways {len(main):5} {len(side):5} {len(small):6} {size // 1024:5} KB')
    country['streets'] = street_index
    print('streets', total // 1024, 'KB')
    print('country', write('country.json', country) // 1024, 'KB', 'places', write('places.json', places) // 1024, 'KB')
    print('areas', sum(write(f'areas-{code}.json', list_) for code, list_ in areas.items()) // 1024, 'KB', {c: len(l) for c, l in areas.items()})
