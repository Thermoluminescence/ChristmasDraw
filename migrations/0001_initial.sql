CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
  organizer_hash TEXT NOT NULL UNIQUE,
  invite_hash TEXT NOT NULL UNIQUE,
  budget INTEGER NOT NULL CHECK(budget > 0),
  currency TEXT NOT NULL,
  draw_at INTEGER NOT NULL,
  zone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'blocked', 'drawn')),
  created_at INTEGER NOT NULL,
  original_draw_at INTEGER,
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  draw_id TEXT,
  CHECK(expires_at <= created_at + 7776000000),
  CHECK(draw_at < expires_at OR status = 'drawn'),
  CHECK((status = 'drawn') = (draw_id IS NOT NULL AND original_draw_at IS NOT NULL))
);
CREATE INDEX events_due ON events(draw_at, id) WHERE status = 'open';
CREATE INDEX events_expiration ON events(expires_at, id);

CREATE TABLE participants (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  wishes TEXT NOT NULL DEFAULT '' CHECK(length(wishes) <= 3000),
  links TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(links) AND json_array_length(links) <= 5),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(event_id, id),
  UNIQUE(event_id, token_hash),
  UNIQUE(event_id, name_key)
);

CREATE TABLE assignments (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  giver_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  draw_id TEXT NOT NULL,
  first_reveal_at INTEGER,
  first_reveal_actor TEXT CHECK(first_reveal_actor IN ('participant', 'organizer')),
  opened_at INTEGER,
  organizer_reveal_at INTEGER,
  PRIMARY KEY(event_id, giver_id),
  UNIQUE(event_id, recipient_id),
  FOREIGN KEY(event_id, giver_id) REFERENCES participants(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY(event_id, recipient_id) REFERENCES participants(event_id, id) ON DELETE CASCADE,
  CHECK(giver_id <> recipient_id),
  CHECK((first_reveal_at IS NULL) = (first_reveal_actor IS NULL))
);

CREATE TRIGGER participant_added AFTER INSERT ON participants
BEGIN
  UPDATE events SET revision = revision + 1 WHERE id = NEW.event_id;
END;
CREATE TRIGGER participant_removed AFTER DELETE ON participants
BEGIN
  UPDATE events SET revision = revision + 1 WHERE id = OLD.event_id;
END;
