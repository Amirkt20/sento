-- What the guest said yes to: how high the deposit is, until when cancelling is free, how long the table
-- waits. When a venue changes its rules, that is for later bookings.
ALTER TABLE reservations ADD COLUMN terms jsonb;

UPDATE reservations r SET terms = v.doc -> 'deposit'
  FROM venues v WHERE v.id = r.venue_id AND r.source = 'app' AND r.status IN ('held', 'confirmed', 'seated', 'passed_on');
