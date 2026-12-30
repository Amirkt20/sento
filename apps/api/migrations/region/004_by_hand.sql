-- For a booking that the venue wrote down itself: where to call when something changes.
ALTER TABLE reservations ADD COLUMN guest_phone text;
