-- Tables next to each other that one group can have. In the room they are a table like the others, that says which ones it is made of.
ALTER TABLE tables ADD COLUMN parts text[];
ALTER TABLE reservations ADD COLUMN parts text[];

-- Every table that somebody has right now or has booked, with one row for each. A booking of tables that go together
-- has more than one. The promise that nobody shares a table is kept here since then, instead of on the bookings.
ALTER TABLE reservations DROP CONSTRAINT one_party_per_table;
CREATE TABLE claims (
  reservation_id text NOT NULL REFERENCES reservations ON DELETE CASCADE,
  table_id       text NOT NULL REFERENCES tables,
  during         tstzrange NOT NULL,
  PRIMARY KEY (reservation_id, table_id),
  -- The promise the whole product rests on. However many API servers run, and whatever a bug or a retry does,
  -- Postgres will not store two live bookings for one table at overlapping times.
  CONSTRAINT one_party_per_table EXCLUDE USING gist (table_id WITH =, during WITH &&)
);
INSERT INTO claims SELECT id, table_id, during FROM reservations WHERE status IN ('held', 'confirmed', 'seated');

-- Postgres keeps the claims itself, so no code can forget to.
CREATE FUNCTION claim_tables() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM claims WHERE reservation_id = OLD.id;
  END IF;
  IF NEW.status IN ('held', 'confirmed', 'seated') THEN
    INSERT INTO claims (reservation_id, table_id, during) SELECT NEW.id, t, NEW.during FROM unnest(COALESCE(NEW.parts, ARRAY[NEW.table_id])) t;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER reservations_claim AFTER INSERT ON reservations FOR EACH ROW EXECUTE FUNCTION claim_tables();
CREATE TRIGGER reservations_claim_again AFTER UPDATE ON reservations FOR EACH ROW
  WHEN (OLD.during <> NEW.during OR OLD.table_id <> NEW.table_id OR OLD.parts IS DISTINCT FROM NEW.parts
    OR (OLD.status IN ('held', 'confirmed', 'seated')) <> (NEW.status IN ('held', 'confirmed', 'seated')))
  EXECUTE FUNCTION claim_tables();

-- Whoever gave up a table late, and waits for somebody else to take it.
DROP INDEX passed_on_waiting;
CREATE INDEX passed_on_waiting ON reservations (venue_id) WHERE status = 'passed_on' AND deposit_status = 'paid';
