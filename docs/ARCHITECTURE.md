# How Sento works, and why it is built this way

## The picture

```mermaid
flowchart LR
  phone([Guest's phone]) & tablet([Venue's tablet]) --> door[Front door<br/>CloudFront, firewall]
  door -- "eu_…" --> euapi
  door -- "us_…" --> usapi
  subgraph eu[Europe]
    euapi[API servers] --> eudb[(Postgres)]
    euapi <--> eured[(Redis)]
    euworker[Worker] --> eudb
    euworker --> eured
  end
  subgraph us[United States]
    usapi[API servers] --> usdb[(Postgres)]
    usapi <--> usred[(Redis)]
    usworker[Worker] --> usdb
    usworker --> usred
  end
  euapi & usapi --> dir[(Directory<br/>accounts)]
  euworker & usworker --> stripe([Stripe, email])
```

This is the large version. Today there is one region, Europe, because the only market
is the Netherlands; the second one shows where a next continent goes.

One program in two roles. The **API** answers requests and keeps live connections
open. It holds no state, so there can be two of them or two hundred. The
**worker** does what may take time or need several tries: refunds, payouts,
emails, letting go of holds that ran out, closing bookings nobody closed.

**Small, it is the same program in one piece.** Started without a role it is the API,
the worker and the web app at once, with one Postgres and nothing else. The directory and
the region then share that database, and what Redis does happens in memory. That is
enough for a first town full of restaurants. Growing out of it means adding settings, not
rewriting: a `REDIS_URL`, two roles, a database per region.

## Growing: more regions, not a bigger database

A dinner in Amsterdam has nothing to do with a dinner in New York. So each region
has its own database with its venues, floors, bookings and money. The only shared
part is the **directory**: accounts, and which regions a person has bookings in.

Every id starts with its region (`eu_r1mb16…`). Nobody has to look up where
something lives; the front door reads it off the address. When Europe gets too
big, split it: a new region name, a new database, and new venues go there.

If one region's database is down, the other carries on. There is a test for that.

## Two people, one table

This is the promise everything else rests on, so it is not left to the code:

```sql
CREATE TABLE claims (
  reservation_id, table_id, during,
  EXCLUDE USING gist (table_id WITH =, during WITH &&)
);
```

Postgres refuses to store two live bookings for one table at overlapping times,
whatever the servers do. It also keeps these claims itself: a trigger adds them when
a booking is held, and takes them away when it ends. Guests, walk-ins, phone bookings
and blocked tables are all bookings, so they can never disagree either. Requests for
the same table wait for each other on a lock first, which turns a deadlock into a
short queue.

**Tables that go together** for a big group are one booking with two or more claims. On
the plan such a group of tables is a table like the others, that says which ones it is
made of (`parts`). So the list, the deposit, the waiting list and moving guests work the
same for it, and whoever takes one of its tables makes the whole of it unavailable.

One test lets sixty guests ask for the same table at the same moment. Exactly one
gets it.

A guest who changes a booking keeps the old table until the new one is theirs: it is one row
that moves, in one step. Two guests who want to swap would each wait for the other, so everybody
queues for the two tables in the same order. A venue that gives guests another table takes the same road.

What staff write down themselves, because somebody rang, has fewer rules than a booking in the app: any table,
any number of people. They know their own room. Two things still hold: the place is open, and nobody else has the table.

**An evening does not keep to its plan.** Claims are about times, and guests who like it stay longer. So seating somebody
also asks who sits at that table now: guests at the door, a walk-in and guests who get another table all wait until the
bill of the party before them is closed. The server asks after queueing for the table, so two hosts who press at the same
moment cannot seat two parties. A bill that everybody forgot closes itself two hours after the end.

**A kitchen is a limit of another kind.** A venue can say how many guests may come in within the same half hour
(`packages/core/src/pace.ts`). No constraint can count that, so bookings in the app for one venue and one time queue for
a lock, and then count who else comes. Twenty-four guests who ask at once for a kitchen that takes six: three couples
get a table. Guests who ring or walk in count, but only the venue decides about them. A time that is full stays in the
list of times without a table, and whoever waits for one hears when the kitchen has room again, at any table that is
free. A venue that wants to know hours ahead hides the times before that. Guests who have a table are expected
already, so they can still come later than they said, but not sooner.

## Money

- **A deposit is a part-payment.** Stripe takes it into the platform's account. It
  moves to the venue only when the bill is closed or the guest did not come. Until
  then a refund needs nobody else's balance. The venue is paid out of that very
  payment, so it does not matter that Stripe needs days to add it to our balance.
- **The books are double entry.** Every movement is a set of rows that adds up to
  zero. The database checks that at commit and never lets a row change.
- **Things happen once.** A lost answer means the phone asks again, and Stripe
  sends webhooks more than once. Holds carry an idempotency key, payments are
  unique by Stripe's id, refunds and payouts have a key of their own.
- **A payment can arrive too late.** If the table is still free, the booking
  stands. If not, the money goes straight back.
- **Nobody pays and has no table.** With iDEAL the guest leaves for their bank, and
  Stripe reports how that ended. The worker also looks by itself, every twenty
  seconds, in case the report got lost. Once the table is gone it closes the
  payment, so nobody pays for nothing either.
- **What was agreed stays agreed.** A booking keeps the deposit rules that the guest said yes to. When the venue
  changes them, that is for later bookings.
- **A deposit moves with its booking.** If the new table asks for less, the difference goes back. A friend who joins
  costs nothing extra, but more than twice the deposit is another booking. Once cancelling is no longer free, a
  booking only moves within its day, and moving to a later hour does not make cancelling free again.
- **A venue can call a booking off.** Then the guest gets everything back, however
  late it is, and the table stays out of the app for that time.
- **A guest chose their own table.** When the venue gives them another one, they hear about it, and from then on they
  can cancel for free until the booking begins.
- **The books are the venue's too.** An owner sees every deposit of a month: what happened, the bill, what we kept
  and when the rest was paid out. The file for the accountant comes from the same ledger, so the two always agree.
- **Pretend money stays pretend.** Every payment and every payout account remembers
  whether it was made without Stripe, in Stripe's test mode, or for real. The worker
  only sends money back or out for payments of the kind that the site takes now.
- **Card numbers never come near us.** The form is Stripe's, in Stripe's frame.

## Live updates

A change and the event that describes it are written in one transaction (an
*outbox*). The worker passes events to Redis, and every API server passes them on
to the phones that are looking. An event only says *what* changed; the app then
asks for the new state. So a missed or repeated event does no harm, and an event
that anyone can hear never contains a name.

The worker looks for new events ten times a second instead of using Postgres's
own `NOTIFY`, because `NOTIFY` makes all commits in the database wait for one lock.

When the app is closed, the same news goes out by email and as a notification. For the
latter a browser gives us an address at the company that made it, and two keys. Every
message is sealed with those keys, so that company carries it but cannot read it, and the
server only writes to the addresses of the browsers' own services: an address comes from
outside, and must not become a way to knock on doors inside. A notification knows when it
stops mattering. A table that is held for ten minutes is no news after eleven.

## Without internet

A cellar has no reception, and the wifi of a restaurant fails on its busiest evening. Two things then still open:
somebody's own bookings, with the code for the door, and the floor and guests of this evening for a venue. A strip at the
top says how old they are.

- **The app itself** is kept by `public/sw.js`, once somebody has signed in: the page and the files that go with it, which
  the build lists in `files.json`. The server always goes first. The kept page only opens when nothing comes for four
  seconds, or when the server is being replaced.
- **What it shows** is kept by `src/api/kept.ts`: the last answer to five questions, in the browser of that person. Signing
  out removes it, and so does somebody else signing in. The guests of a venue are gone from its tablet after a day and a half.
- **What is not kept** is anything that others can change meanwhile, first of all which tables are free.
- **What did not load is never shown as nothing.** "Nobody has booked" and "we do not know" are different answers, and a
  restaurant would send its cook home over the first one. So a screen says that something did not load, with a button to
  try again. While another day loads, the old one stays dimmed and cannot be pressed.
- **Nothing can be changed** without internet. Two waiters with a tablet each would seat two parties at one table, and the
  app says "No connection" instead of putting it right later.
- **A dead line** often stays open without a word. The server says something every 25 seconds, so after 40 seconds of
  silence the app connects again, and when that fails it says so. When the line is back, everything on the screen is asked
  for again.

## What is new at a place

Whoever saves a place hears about its new offers and events, unless they switch that off. A popular bar can have a
hundred thousand of them, so this is a chain of small jobs, five hundred guests at a time. Each one marks itself as done in the
same transaction that writes its messages, so a server that stops halfway leaves nobody out and tells nobody twice.

A few rules keep it welcome: it waits five minutes, for second thoughts and spelling. A place speaks once a day at most,
and whatever else it publishes until then goes into the same message. Nothing goes out between nine at night and ten in the
morning, and never by email, because nobody asked for that.

## Finding a table quickly

The list of places depends on who asks, but most of the work behind it does not.
The country is divided into hexagons (H3) of about five square kilometres. For each,
the servers keep the venues, and for a few seconds the free times. Everybody in
the same part of town shares those. Only the last step is personal: scoring by
taste, distance and rating, in memory, without the database.

The list looks around in rings, 2.5 km first and the whole country last, and stops as
soon as there is enough to choose from. In a city that is the next street; in Zeeland it is
the next town. Distances are those of the road, not of a bird. When somebody asks for
something rare in the whole country, Postgres picks the nearest four hundred
that fit, and only those are looked at.

So the load on Postgres follows the number of neighbourhoods people look at, not
the number of people. What the list shows may be a few seconds old. Taking a
table always asks Postgres.

Floor plans are cached by version. Any change to a venue raises its version
*before* people are told to look again, so nobody is sent to an old copy.

Whoever changes a booking holds one connection to Postgres and may then want to know the rules of the venue.
If that needed a second connection from the same pool, a crowd could take all of them and wait for each other. So such
look-ups have two connections of their own (`aside` in `db.ts`). A test with nine people and two connections keeps it that way.

Redis holds nothing that is not also in Postgres. Without it the app is slower and
live updates pause; nothing is lost.

## Sun, friends, the middle and the view

Four things that look like magic and are arithmetic, with the rules in `packages/core`:

- **Sun on the terrace.** An owner says once which way the plan points. From the date, the
  time and the place follows where the sun stands, and from there which tables catch it
  and until when. It cannot know about clouds or a tall neighbour, so the app says "if the sky is clear".
- **Meeting in the middle.** With more than one starting point, the list looks around the
  spot where everybody has about the same way to go, and every card says how far it is for each.
- **Inviting the table.** The link holds a secret of its own, made when the host asks for it. A friend
  needs no account; a second secret in their browser lets only them change their answer. What
  they cannot eat goes to the venue and to nobody else at the table.
- **Looking from a chair.** The plan is to scale, so it is also a room that one can sit in. `apps/web/src/floor/view.ts`
  draws what somebody sees from there, from far to near on a plain canvas, in the light of that hour. There is no 3D
  library, no photo and nothing extra for the owner to do; the 10 kB are only loaded by whoever looks. What is ahead,
  behind and beside them also comes as a sentence, for people who cannot see the drawing.

## The map

The outline of the country, its towns, postcodes and the streets of the larger cities come
with the app as drawings (`apps/web/public/map`). So the map works without any map company, in
the colours of the app, also when nothing else loads. The live site lays the street map
of the Dutch land registry under it when somebody zooms in, and asks the registry for addresses.
Both are free and need no key. If they do not answer, the drawings stay.

## What was measured

`npm run load`, on one machine with two cores that also ran Postgres, Redis, the
worker and the program making the requests. 1,500 venues in one city, 40,400
bookings on the evening everybody asked about, 50 connections at once:

| | per second | half were answered within |
| --- | --- | --- |
| The list of places near me | 250 | 190 ms |
| A floor plan | 4,800 | 9 ms |
| Tables booked, from hold to paid | 105 | 190 ms for each step |

No table was given twice, and the books added up to zero.

In one piece, with a tenth of a processor and 512 MB, which is what a free host gives, the site
is up after twenty seconds and takes 85 MB. Signing up takes three seconds there, because hashing
a password is slow on purpose; a list takes a tenth of a second.

More API servers raise the first two. Bookings depend on the region's database:
make that bigger first, then open another region. These are numbers from a small
test machine with pretend payments. Measure again on the real thing before a
launch.

## Privacy and safety

- Bars that serve alcohol stay hidden until a guest's birth date says they are old
  enough *in that country*, and never below 18. The server checks it again at
  every booking. The birth date can be set once.
- Every real place has an address, a phone number and a KVK number on its page, with each booking, in the mail and in the
  calendar. A search engine gets the same as schema.org data, and `/sitemap.xml` lists the pages. The invented places have
  no address, because it could be somebody's, and search engines are asked to stay away as long as they are there.
- Anybody can look around: the list, the map and every restaurant, but no bars that serve alcohol. An account is only for
  a table, a saved place or a bar. Where a visitor sets off from and the table they had in mind wait in their own browser
  tab, so signing up brings them back to that table.
- Passwords are hashed with scrypt. Access tokens live fifteen minutes; the refresh
  token sits in a cookie scripts cannot read and changes at every use. If an old
  one ever turns up, that sign-in ends: somebody has a copy.
- A new venue is seen by nobody but its own people until the operator of the site has looked it up and
  let it in. Until then it has little room for pictures, so that nobody can use the site as a free disk.
- Anybody can say that something is wrong with a place, with or without an account, which European law asks of
  every site where others put things online. The operator can take the place offline and call off its bookings,
  its owners hear why, and whoever told us hears what came of it.
- A picture is judged by its first bytes, not by its name, and is never sent as anything but a picture.
- Google sign-in takes an address back from anybody who registered it with a
  password before and never confirmed it, because Google proves who owns it and a sign-up form does not.
- Nobody can book out a place for nothing. Without a deposit, a guest has one table at a time and five ahead at most,
  waits for ten evenings at most, and confirms their address first: six digits by mail, once. That starts by itself when the site's mail reaches
  everybody (`reachesGuests`), and is never in the way while our own mail is down.
- A guest who sets off tells the venue a time and not a place: the phone works out the minutes by itself.
- Where somebody is standing never appears in an address, so it never lands in a log. Nor does a link that opens something:
  the secret for a new password stands behind a `#`, which browsers keep to themselves, and invitations are cut short.
- A venue sees a guest's name and visits, and no number that two venues could compare. An owner adds colleagues by their
  address, ten an hour at most, and only hears their names once the place has been let in.
- One person has thirty live connections at most, and one address a thousand.
- Somebody who books by phone never agreed to anything with us. Their name and number are for the venue alone, and gone
  thirty days after the evening.
- Guests can download everything stored about them, and delete their account.
  Venues keep the amounts their books need, with nobody's name on them.

## For everybody

The yardstick is WCAG 2.2, level AA, which is also what the European accessibility law asks of a shop.
`e2e/access.spec.ts` goes through every screen with axe-core at every change, books a table with nothing but
a keyboard, and looks whether anything sticks out on a phone of 320 pixels. Two things are easy to break:

- **Where the keyboard is.** A new screen puts it at its heading (`useArrive`), and Back puts it on the place somebody
  came from. Without that, a screen reader keeps talking about a button that is gone.
- **What a button is called.** The name begins with what is written on it. Whoever talks to their phone says what they see.

If one screen breaks, the others stay (`Safe`), and the page tells the server what happened (`/v1/problems`).

## Not built yet

- **Native apps.** The web app installs on the home screen and works like an app.
  For the stores, wrap it with Capacitor or write native clients against the same
  API (`/v1/openapi.json` describes it).
- **Notifications in native apps.** The web app has them. On an iPhone that takes a place on
  the home screen first; an app from the store would use Apple's and Google's own services.
- **Shared links on the large set-up.** Where the server also sends the page, a chat shows the name of
  the place or the invitation that a link leads to. Behind CloudFront the page is a plain file, so every
  link shows the same picture.
- **Reading along.** Once a venue has been let in, nobody looks at its texts and pictures before guests see them.
  Somebody has to report them.
