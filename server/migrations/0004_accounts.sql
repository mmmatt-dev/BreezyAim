-- Having an account no longer means taking part in the leaderboards. NULL until the player has chosen: what they had made public
-- stays, and nothing new is accepted. 1 takes part. 0 takes their runs out of sight. Everyone from before this starts at NULL.
ALTER TABLE players ADD COLUMN leaderboards INTEGER;
-- When they last changed it.
ALTER TABLE players ADD COLUMN chosen INTEGER;
-- Leaderboards show "Player ID" instead of the name.
ALTER TABLE players ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0;

CREATE INDEX identities_player ON identities (player);
CREATE INDEX tokens_player ON tokens (player);

-- What a player deleted, so that no game puts it straight back. Only a better score is accepted.
CREATE TABLE deleted_scores (
    player INTEGER NOT NULL REFERENCES players (id),
    board TEXT NOT NULL REFERENCES boards (id),
    score REAL NOT NULL,
    deleted INTEGER NOT NULL,
    PRIMARY KEY (player, board)
) WITHOUT ROWID;

-- Runs that an admin hid and their player then deleted. Without this, deleting one would be a way to upload it again.
-- It doesn't say whose they were.
CREATE TABLE refused_runs (id TEXT PRIMARY KEY) WITHOUT ROWID;

-- Hashes of the logins of banned players who deleted their account, so that a new one is banned too.
CREATE TABLE banned_logins (hash TEXT PRIMARY KEY) WITHOUT ROWID;

-- Replay files to delete, and from when. A file is listed here before its run is, and again before its run goes, so none can be
-- left behind without anything that points to it.
CREATE TABLE trash (key TEXT PRIMARY KEY, after INTEGER NOT NULL) WITHOUT ROWID;
