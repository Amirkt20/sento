-- When a guest who is on the way will be there. Only the time: where they are stays on their phone.
ALTER TABLE reservations ADD COLUMN eta_at timestamptz;
