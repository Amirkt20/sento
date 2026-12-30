-- To find the message about new offers that is waiting for a place, among all the reminders that are waiting too.
CREATE INDEX jobs_offer ON jobs ((payload->>'venueId')) WHERE kind = 'offer' AND done_at IS NULL;
