-- Places that guests want to find again. Unless they say otherwise, they also hear about new offers and events there.
CREATE TABLE saved (
  user_id    text NOT NULL,
  venue_id   text NOT NULL REFERENCES venues,
  news       boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, venue_id)
);
CREATE INDEX saved_venue ON saved (venue_id, user_id) WHERE news;

-- When the people who saved it last heard from this place. Once a day is plenty.
ALTER TABLE venues ADD COLUMN told_at timestamptz;
-- What is new, when that is what a notice is about.
ALTER TABLE notices ADD COLUMN title text;
