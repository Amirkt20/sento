-- Browsers that want to hear from us while the app is closed. The address is
-- the browser's own, at the company that made it. What we send there is sealed
-- with these two keys, so that only that browser can read it.
CREATE TABLE devices (
  endpoint   text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users ON DELETE CASCADE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  -- About what: a guest's own bookings, or those of the venues they work for.
  guest      boolean NOT NULL DEFAULT false,
  venue      boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (guest OR venue)
);
CREATE INDEX devices_user ON devices (user_id);
