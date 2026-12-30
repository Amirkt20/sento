# Sento

Reservations by the table, for restaurants and bars in the Netherlands. Guests see
the room from above, choose their own table and pay a deposit that comes off the
bill. Venues draw their floor plan, set the deposit and run the evening from a tablet.

**Online:** [sento-nl.up.railway.app](https://sento-nl.up.railway.app) for guests, and
[/venue-app](https://sento-nl.up.railway.app/venue-app) for venues. Every place in it is invented and
no real money moves. A second copy to try things on: [sento-lvtq.onrender.com](https://sento-lvtq.onrender.com).
Both take whatever is pushed to `main`.

## What it does

- **Guests** get a list by taste, distance and rating, or say what they want: "sushi in Utrecht for 4 under 40". On the
  plan of the room they see which tables are free, which are quiet and when the sun reaches them, and they can look
  around from the chair itself. A big group gets tables that go together. They pay the deposit with iDEAL or a card,
  invite friends who each pick a chair, change the booking or pass it on, and split what is left of the bill. When they
  leave home they say so, and the venue sees in how many minutes they are there. They save places, and hear when there is
  a new offer or event. Anybody can look around first; an account is only for a table.
- **Bars** have moods, drinks and a door policy. Whoever is too young for one never sees it.
- **Venues** draw their room, paste the text of their menu, and set the deposit, hours, days off, offers and events,
  once or every Thursday. They say how many guests the kitchen can take in half an hour, and how soon somebody has to
  book. On the evening itself they see who is coming, late or at the door, and when the rush is. They write down who
  rings, seat walk-ins, give guests another table, print the list for the kitchen, and close the bill with the deposit
  taken off. The money goes to their bank account, and the bookkeeper gets a file.
- **On a phone** it installs like any other app and sends notifications, without an app store. The tablet of a venue gets
  an app of its own, which opens on the floor. Without internet a guest still has the code for the door, and a venue
  still sees who is coming.
- **Whoever runs the site** lets new places in, reads what people report, can take a place offline, and sees how the
  whole site is doing: guests, bookings per week, no-shows, deposits and what it earns.

## Run it

You need Docker.

```sh
docker compose up --build
```

- Guests: http://localhost:4000
- Venues: http://localhost:4000/venue-app
- The people behind the site, who let new venues in and run the sample ones: the
  same address, with `operator@example.com` and `only-for-this-machine`

It starts with 96 invented restaurants and bars in all twelve provinces. Until you add
keys (see `.env.example`), payments are pretend and no emails are sent.

## Put it online

It is one image and one Postgres. Every host that runs a `Dockerfile` can run it;
[Railway and Render](docs/OPERATIONS.md#small-one-program) are written out step by step.
For many servers in the AWS cloud there is a [Terraform setup](docs/OPERATIONS.md#large-aws).

## Work on it

```sh
npm install
docker compose up -d postgres
cp .env.example .env
npm run dev          # http://localhost:5173
```

With Postgres and Redis installed on your own machine you can skip Docker:
`npm run stack` starts a throwaway pair of databases, the API and the worker, the way
they run on many servers.

| Command | What it checks |
| --- | --- |
| `npm test` | The booking rules, the sample data and the front-door routing. No services needed. |
| `npm run test:api` | The server against a real Postgres and Redis, which it starts itself. |
| `npm run test:demo` | The preview in a browser: the whole product on one page, without a server. |
| `npm run test:live` | The real app in several browsers at once, with everything behind it. |
| `npm run load` | How much one server takes: 1,500 venues, 50 connections, about a minute. |

`stack`, `test:api`, `test:live` and `load` start databases of their own, and need the
ordinary packages for that: `apt install postgresql redis-server`, or
`brew install postgresql@16 redis`. The two browser tests need
`npx playwright install chromium` once.

## What is where

| Folder | |
| --- | --- |
| `packages/core` | The rules: deposits, ages, opening hours, who gets a table, where the sun stands. No input or output, so the server, the worker and the preview all run the same code. |
| `packages/seed` | Invented venues, plans and bookings, and the markets we are open in. |
| `apps/api` | HTTP API, live updates and the background worker. |
| `apps/web` | The guest app, the venue app, the page friends see, and the preview. |
| `infra` | The cloud setup in Terraform (OpenTofu). |
| `docs` | [How it works and why](docs/ARCHITECTURE.md), [running it for real](docs/OPERATIONS.md), [what it costs to grow](docs/COSTS.md). |

- **Another language:** translate `apps/web/src/i18n/en.ts` into a file next to it and add
  one line to `DICTIONARY` in `index.tsx`. Dates, money and distances follow by themselves.
- **Another name:** start in `packages/core/src/brand.ts`. It lists the other files that have it.
- **Another country:** see [the operations guide](docs/OPERATIONS.md#another-country).

## Credits

The map in `apps/web/public/map` is drawn from open data by `apps/web/scripts/make-maps.py`:

| What | From | Licence |
| --- | --- | --- |
| Provinces, municipalities, neighbourhoods | CBS and Kadaster, by way of [cartomap](https://github.com/cartomap/nl) | CC BY 4.0 |
| Streets of the larger cities (`streets-*.json`) | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, by way of [index-large-cities](https://github.com/anvaka/index-large-cities) | ODbL, also for these files |
| Rivers, motorways, built-up areas | [Natural Earth](https://www.naturalearthdata.com) | Public domain |
| Towns and postcodes | [4pp](https://github.com/bobdenotter/4pp) | MIT |

The live site adds the street map and the address search of [PDOK](https://www.pdok.nl)
(Kadaster, CC BY 4.0). The typefaces are Gabarito and Hanken Grotesk (SIL Open Font License).
