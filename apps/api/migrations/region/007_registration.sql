-- Guests may read who they deal with, so the company number is on the page of the place as well.
UPDATE venues SET doc = doc || jsonb_build_object('registration', registration) WHERE registration IS NOT NULL;
