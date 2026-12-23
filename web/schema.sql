-- users and user_sessions have the same names and columns as the ones Medical
-- Safety's account code uses, so that code can move between the two.
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

-- One row per signed-in browser or extension. Only the token's SHA-256 is kept.
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx ON user_sessions (user_id);

-- One JSON document per user and kind of data. The version goes up on each
-- write, so that a stale copy can't overwrite a newer one.
CREATE TABLE IF NOT EXISTS documents (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- Password reset links. Only the token's SHA-256 is kept.
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens (user_id, purpose);

-- When the terms and conditions were agreed to, at sign-up.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

-- The answers to the sign-up form's images, each good for one try.
CREATE TABLE IF NOT EXISTS signup_captchas (
  id TEXT PRIMARY KEY,
  answer TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

-- What was found of each web page for its preview card (title, hero image, or a PDF's first
-- page as a picture), shared by all users because it is about the page. A page that gave
-- nothing is tried again after a day.
CREATE TABLE IF NOT EXISTS page_previews (
  url TEXT PRIMARY KEY,
  title TEXT,
  image TEXT,
  picture BYTEA,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The browsers and devices a user has signed in on, which check in about once an hour. Of those
-- seen lately the one with the lowest id (the one registered first) is the one that sounds alarms.
CREATE TABLE IF NOT EXISTS devices (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_id)
);

-- How often the device is expected to check in: the one that sounds the alarms every 15 minutes, so
-- that when it goes away another takes over quickly; the others hourly.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS every_minutes INTEGER NOT NULL DEFAULT 60;

-- Administrators see the Admin page. The first one is named here, only as the column is made,
-- so that taking the access away later stays done when this file is run again.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'is_admin') THEN
    ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE;
    UPDATE users SET is_admin = TRUE WHERE lower(email) = 'cohan.sujay@gmail.com';
  END IF;
END $$;

-- When each user last did something on the website, for the Admin page. Kept on the user's row,
-- not on the session, so that it survives signing out. Before this, the only trace was signing in.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'last_active_at') THEN
    ALTER TABLE users ADD COLUMN last_active_at TIMESTAMPTZ;
    UPDATE users u SET last_active_at = (SELECT max(s.created_at) FROM user_sessions s WHERE s.user_id = u.id);
  END IF;
END $$;

-- Terminal time tracking (terminal/install.sh). Its tokens can only add time records, so they
-- are kept apart from sign-ins. Only the token's SHA-256 is kept.
CREATE TABLE IF NOT EXISTS terminal_tokens (
  id BIGSERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ
);
-- Stretches of work on a project, known by its web address, in seconds since 1970. Those of one
-- address that are close together are joined.
CREATE TABLE IF NOT EXISTS terminal_spans (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  start_at BIGINT NOT NULL,
  end_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS terminal_spans_idx ON terminal_spans (user_id, url, end_at);

-- When the account's owner showed that the address is theirs, which is needed before the site
-- will email other people in their name.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

-- Meeting invitations (invites.py). Times are whole minutes since 1970, and slots are
-- [[start, end], ...]. busy is the sender's taken time as it was when the invitation was sent.
CREATE TABLE IF NOT EXISTS meetings (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  base_url TEXT NOT NULL,
  timezone TEXT NOT NULL,
  reply_to TEXT NOT NULL, -- The sender's own address.
  message TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL CHECK (mode IN ('in-person', 'video', 'phone')),
  url TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL,
  proposed JSONB NOT NULL,
  busy JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed', 'cancelled', 'replaced')),
  start_at BIGINT,
  reminded BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS meetings_user_idx ON meetings (user_id, created_at);

-- One row per person invited. grp numbers the confirmation groups: any one of a group answers
-- for all of it, and the latest answer is the group's.
CREATE TABLE IF NOT EXISTS meeting_invitees (
  id BIGSERIAL PRIMARY KEY,
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  grp INTEGER NOT NULL,
  in_charge BOOLEAN NOT NULL,
  answer TEXT CHECK (answer IN ('yes', 'no', 'counter')),
  slots JSONB NOT NULL DEFAULT '[]',
  answered_at TIMESTAMPTZ,
  reminders INTEGER NOT NULL DEFAULT 0,
  reminded_at TIMESTAMPTZ,
  UNIQUE (meeting_id, email)
);

-- Who has asked for no more invitations: from one sender, or from anyone (user_id NULL).
CREATE TABLE IF NOT EXISTS mail_optouts (
  email TEXT NOT NULL,
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_optouts_idx ON mail_optouts (lower(email), coalesce(user_id, 0));

-- When each person first opened their page, for the sender's status card.
ALTER TABLE meeting_invitees ADD COLUMN IF NOT EXISTS viewed_at TIMESTAMPTZ;

-- The invitation's subject line, if the sender changed it from the usual one.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT '';

-- What the user is called, as entered on the account page. Its first word names them in invitations.
ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';

-- A finished invitation the sender has removed from their list. It is kept, so that the day's
-- limit still counts it and old links still say what became of it.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE;

-- The length of meeting each person answered with, which may not be the one asked for.
ALTER TABLE meeting_invitees ADD COLUMN IF NOT EXISTS duration INTEGER;

-- When reminders go out, as the minute of the day in the meeting's time zone, and how many a
-- week while the group hasn't answered.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS remind_at INTEGER NOT NULL DEFAULT 360;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS remind_most INTEGER NOT NULL DEFAULT 1;

-- When each reminder went to the person, and when they last opened their page, so that the
-- sender can see what a reminder led to.
ALTER TABLE meeting_invitees ADD COLUMN IF NOT EXISTS reminder_times JSONB NOT NULL DEFAULT '[]';
ALTER TABLE meeting_invitees ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ;

-- When the sender used their one request to be allowed to write again.
ALTER TABLE mail_optouts ADD COLUMN IF NOT EXISTS requested_at TIMESTAMPTZ;

-- Goes up when the sender changes what those invited see.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0;

-- How many times the user has opened each page that carries a line of instruction ({"goals": 3,
-- "plan": 1}), so that the line can go after the first few.
ALTER TABLE users ADD COLUMN IF NOT EXISTS instruction_views JSONB NOT NULL DEFAULT '{}';

-- When the sender first opened their own copy of the invitation.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS sender_viewed_at TIMESTAMPTZ;
