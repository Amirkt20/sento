-- The directory: the one database every region shares. It answers "who is this
-- person" and "which region holds their bookings", and nothing about bookings.

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE markets (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  country    text NOT NULL,
  time_zone  text NOT NULL,
  currency   char(3) NOT NULL,
  region     text NOT NULL,
  lat        double precision NOT NULL,
  lng        double precision NOT NULL,
  -- From which age the law lets somebody be served any alcoholic drink. Empty where it is not sold.
  drinking_age smallint
);

CREATE TABLE users (
  id            text PRIMARY KEY,
  email         citext NOT NULL UNIQUE,
  password_hash text,
  google_sub    text UNIQUE,
  birth_date    date,
  -- Name, tastes, drinks, diets, home. Always read and written as one piece.
  profile       jsonb NOT NULL,
  -- Works for us: looks at new venues before guests see them.
  operator      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL)
);

-- Refresh tokens are single use. A family is one signed-in device: if a token
-- is ever used twice, somebody copied it, and the whole family is revoked.
CREATE TABLE refresh_tokens (
  hash       bytea PRIMARY KEY,
  family     text NOT NULL,
  user_id    text NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family ON refresh_tokens (family);
CREATE INDEX refresh_tokens_user ON refresh_tokens (user_id);

-- Links to choose a new password. Each works once, for half an hour.
CREATE TABLE password_resets (
  hash       bytea PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_resets_user ON password_resets (user_id);

-- Which regions to ask for this person's bookings and venues.
CREATE TABLE user_regions (
  user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  region  text NOT NULL,
  PRIMARY KEY (user_id, region)
);

-- What the server made up for itself, where nobody gave it one.
CREATE TABLE secrets (
  name  text PRIMARY KEY,
  value text NOT NULL
);
