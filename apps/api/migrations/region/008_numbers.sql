-- Bookings are added in the order of time, so a few kilobytes are enough to find the last weeks among all of them.
CREATE INDEX reservations_made ON reservations USING brin (created_at);
-- The invented places, without opening the page of every place there is.
CREATE INDEX venues_sample ON venues (id) WHERE doc @> '{"sample": true}';
