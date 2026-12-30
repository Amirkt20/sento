-- What people say is wrong with a place. A person looks at each of them, and whoever said it hears what came of it.
CREATE TABLE reports (
  id         text PRIMARY KEY,
  venue_id   text NOT NULL REFERENCES venues ON DELETE CASCADE,
  reason     text NOT NULL,
  text       text NOT NULL DEFAULT '',
  -- Null for somebody without an account.
  user_id    text,
  -- Where to answer. Null when they do not want to hear anything.
  email      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at    timestamptz
);
CREATE INDEX reports_open ON reports (venue_id) WHERE done_at IS NULL;

-- A place that was open, and that guests do not see any more.
ALTER TABLE venues DROP CONSTRAINT venues_state_check;
ALTER TABLE venues ADD CONSTRAINT venues_state_check CHECK (state IN ('new', 'open', 'declined', 'offline'));
