-- One region: venues, their floors, and every booking at them. A booking only
-- ever touches one venue, so nothing here needs to know another region exists.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE venues (
  id           text PRIMARY KEY,
  market_id    text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('restaurant', 'bar')),
  name         text NOT NULL,
  -- H3 cell (resolution 7, about 5 km2). The guest's list reads whole cells.
  hex          text NOT NULL,
  -- Longitude and latitude on a Mercator map, where near is near in every direction. For searches that go further than the cells.
  spot         point NOT NULL,
  -- New places are looked at by somebody before guests see them.
  state        text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'open', 'declined')),
  -- Its number at the Chamber of Commerce.
  registration text,
  -- Hours, deposit rules, menu, offers and so on: read thousands of times for
  -- each write, and always together.
  doc          jsonb NOT NULL,
  rating_sum   bigint NOT NULL DEFAULT 0,
  rating_count integer NOT NULL DEFAULT 0,
  payout_account text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX venues_hex ON venues (hex) WHERE state = 'open';
CREATE INDEX venues_spot ON venues USING gist (spot) WHERE state = 'open';
CREATE INDEX venues_new ON venues (created_at) WHERE state = 'new';

CREATE TABLE venue_members (
  venue_id text NOT NULL REFERENCES venues ON DELETE CASCADE,
  user_id  text NOT NULL,
  role     text NOT NULL CHECK (role IN ('owner', 'manager', 'host')),
  PRIMARY KEY (venue_id, user_id)
);
CREATE INDEX venue_members_user ON venue_members (user_id);

-- Pictures, already made small by the phone that sent them. An id never gets
-- another picture, so whatever stands in front can keep its copy for ever and
-- this table is read about once for each.
CREATE TABLE photos (
  id         text PRIMARY KEY,
  venue_id   text NOT NULL REFERENCES venues ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp')),
  width      integer NOT NULL,
  height     integer NOT NULL,
  bytes      bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE photos ALTER COLUMN bytes SET STORAGE EXTERNAL; -- compressing a JPEG again only costs time
CREATE INDEX photos_venue ON photos (venue_id);

CREATE TABLE floors (
  id       text PRIMARY KEY,
  venue_id text NOT NULL REFERENCES venues ON DELETE CASCADE,
  sort     smallint NOT NULL,
  name     text NOT NULL,
  outdoor  boolean NOT NULL DEFAULT false,
  -- Which way the top of the plan looks, in degrees from north. Empty when nobody has said.
  north    smallint,
  width    integer NOT NULL CHECK (width BETWEEN 100 AND 10000),
  height   integer NOT NULL CHECK (height BETWEEN 100 AND 10000),
  fixtures jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX floors_venue ON floors (venue_id);

CREATE TABLE tables (
  id               text PRIMARY KEY,
  venue_id         text NOT NULL REFERENCES venues ON DELETE CASCADE,
  floor_id         text NOT NULL REFERENCES floors ON DELETE CASCADE,
  label            text NOT NULL,
  seats            smallint NOT NULL CHECK (seats BETWEEN 1 AND 40),
  min_party        smallint NOT NULL CHECK (min_party >= 1),
  bookable         boolean NOT NULL,
  -- Shape, position, features, its own deposit.
  layout           jsonb NOT NULL,
  -- A table that was removed from the plan stays, because old bookings name it.
  removed_at       timestamptz,
  CHECK (min_party <= seats)
);
CREATE INDEX tables_venue ON tables (venue_id) WHERE removed_at IS NULL;

CREATE TABLE reservations (
  id              text PRIMARY KEY,
  code            text NOT NULL,
  venue_id        text NOT NULL REFERENCES venues,
  table_id        text NOT NULL REFERENCES tables,
  table_label     text NOT NULL,
  guest_id        text,
  guest_name      text NOT NULL DEFAULT '',
  party           smallint NOT NULL CHECK (party >= 0),
  service         text NOT NULL,
  -- The evening it belongs to: 00:30 counts as the night before.
  business_date   date NOT NULL,
  starts_at       timestamptz NOT NULL,
  -- The time nobody else can have the table.
  during          tstzrange NOT NULL CHECK (NOT isempty(during)),
  source          text NOT NULL CHECK (source IN ('app', 'walk_in', 'phone', 'block')),
  status          text NOT NULL CHECK (status IN ('held', 'confirmed', 'seated', 'completed', 'expired', 'cancelled', 'passed_on', 'no_show')),
  hold_expires_at timestamptz,
  arrived_at      timestamptz,
  late_minutes    smallint NOT NULL DEFAULT 0,
  deposit_amount  bigint NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  deposit_status  text NOT NULL DEFAULT 'none' CHECK (deposit_status IN ('none', 'due', 'paid', 'credited', 'refunded', 'kept')),
  bill_total      bigint CHECK (bill_total >= 0),
  currency        char(3) NOT NULL,
  occasion        text,
  note            text NOT NULL DEFAULT '',
  diets           text[] NOT NULL DEFAULT '{}',
  -- The end of the link for friends, and everybody who has answered it.
  invite          text UNIQUE,
  guests          jsonb NOT NULL DEFAULT '[]',
  reviewed        boolean NOT NULL DEFAULT false,
  -- Invented, for trying the app. The worker does not decide how these ended.
  sample          boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),

  -- The promise the whole product rests on. However many API servers run, and
  -- whatever a bug or a retry does, Postgres will not store two live bookings
  -- for one table at overlapping times.
  CONSTRAINT one_party_per_table
    EXCLUDE USING gist (table_id WITH =, during WITH &&)
    WHERE (status IN ('held', 'confirmed', 'seated'))
);
CREATE INDEX reservations_day ON reservations (venue_id, business_date);
CREATE INDEX reservations_guest ON reservations (guest_id, starts_at DESC) WHERE guest_id IS NOT NULL;
CREATE UNIQUE INDEX reservations_code ON reservations (venue_id, business_date, code);
CREATE UNIQUE INDEX one_hold_per_guest ON reservations (guest_id) WHERE status = 'held';
CREATE INDEX holds_running ON reservations (hold_expires_at) WHERE status = 'held';
CREATE INDEX passed_on_waiting ON reservations (table_id) WHERE status = 'passed_on' AND deposit_status = 'paid';
-- What the worker looks through every minute for bookings that nobody closed.
CREATE INDEX still_open ON reservations (upper(during)) WHERE status IN ('confirmed', 'seated');

CREATE TABLE waitlist (
  id            text PRIMARY KEY,
  venue_id      text NOT NULL REFERENCES venues ON DELETE CASCADE,
  guest_id      text NOT NULL,
  guest_name    text NOT NULL,
  business_date date NOT NULL,
  service       text NOT NULL,
  party         smallint NOT NULL CHECK (party >= 1),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, guest_id, business_date, service)
);

CREATE TABLE reviews (
  reservation_id text PRIMARY KEY REFERENCES reservations,
  venue_id       text NOT NULL REFERENCES venues,
  stars          smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notices (
  id             text PRIMARY KEY,
  user_id        text NOT NULL,
  kind           text NOT NULL,
  venue_id       text NOT NULL,
  venue_name     text NOT NULL,
  reservation_id text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notices_user ON notices (user_id, created_at DESC);

-- ── Money ───────────────────────────────────────────────────────────────────

CREATE TABLE payments (
  id             text PRIMARY KEY,
  reservation_id text NOT NULL REFERENCES reservations,
  provider       text NOT NULL,
  provider_ref   text NOT NULL,
  amount         bigint NOT NULL CHECK (amount > 0),
  refunded       bigint NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount),
  currency       char(3) NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
CREATE INDEX payments_reservation ON payments (reservation_id);

-- Double entry: every movement is a set of rows that adds up to zero. Accounts
-- are 'processor', 'deposits', 'fees' and 'venue:<id>'. Rows are never changed.
CREATE TABLE ledger (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry          text NOT NULL,
  account        text NOT NULL,
  amount         bigint NOT NULL CHECK (amount <> 0),
  currency       char(3) NOT NULL,
  reservation_id text NOT NULL REFERENCES reservations,
  memo           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entry ON ledger (entry);
CREATE INDEX ledger_account ON ledger (account, created_at);
CREATE INDEX ledger_reservation ON ledger (reservation_id);

CREATE FUNCTION ledger_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(amount) FROM ledger WHERE entry = NEW.entry) <> 0 THEN
    RAISE EXCEPTION 'ledger entry % does not add up to zero', NEW.entry USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
-- Checked at commit, once all rows of the entry are in.
CREATE CONSTRAINT TRIGGER ledger_balances AFTER INSERT ON ledger
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_must_balance();

CREATE FUNCTION ledger_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- An invented booking may go again, together with everything it left behind.
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM reservations WHERE id = OLD.reservation_id AND sample) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ledger rows cannot be changed; write a correcting entry';
END $$;
CREATE TRIGGER ledger_final BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_is_final();

-- ── Things to do after the transaction ──────────────────────────────────────

-- Live events, written in the same transaction as the change they describe, so
-- a crash can delay one but never lose it or invent it.
CREATE TABLE outbox (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel    text NOT NULL,
  event      jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Work that talks to the outside world and may need several tries.
CREATE TABLE jobs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind       text NOT NULL,
  payload    jsonb NOT NULL,
  run_at     timestamptz NOT NULL DEFAULT now(),
  attempts   smallint NOT NULL DEFAULT 0,
  last_error text,
  done_at    timestamptz
);
CREATE INDEX jobs_waiting ON jobs (run_at) WHERE done_at IS NULL;

-- A phone on bad wifi sends the same request twice. The second gets the first one's answer.
CREATE TABLE idempotency (
  user_id    text NOT NULL,
  key        text NOT NULL,
  -- Empty while the first request is still running.
  response   jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_age ON idempotency (created_at);
