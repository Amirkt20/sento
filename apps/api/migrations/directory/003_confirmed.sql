-- Whether somebody has shown that they read the mail of their address: with a code, with a link for a new password, or through Google.
ALTER TABLE users ADD COLUMN email_confirmed_at timestamptz;
UPDATE users SET email_confirmed_at = created_at WHERE google_sub IS NOT NULL OR operator;

-- The code that somebody still has to type. One at a time, perhaps for another address than the one they signed up with.
CREATE TABLE email_codes (
  user_id    text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  email      citext NOT NULL,
  hash       bytea NOT NULL,
  tries      smallint NOT NULL DEFAULT 0,
  -- How many we have sent since `since`, so that nobody fills a stranger's mailbox.
  sent       smallint NOT NULL DEFAULT 1,
  since      timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Our own mail did not work. That should not keep anybody from their table.
  failed     boolean NOT NULL DEFAULT false
);
