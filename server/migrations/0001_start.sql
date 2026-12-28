CREATE TABLE players (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    banned INTEGER NOT NULL DEFAULT 0,
    -- Uploads in the current hour, for the limit.
    hour INTEGER NOT NULL DEFAULT 0,
    uploads INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL
);

-- How a player logs in. One player can have several, such as Discord and Steam.
CREATE TABLE identities (
    provider TEXT NOT NULL,
    account TEXT NOT NULL,
    player INTEGER NOT NULL REFERENCES players (id),
    PRIMARY KEY (provider, account)
) WITHOUT ROWID;

-- Logins on their way from the browser to the game. `code` is the hash of a secret that only the game has.
CREATE TABLE logins (
    code TEXT PRIMARY KEY,
    ticket TEXT NOT NULL,
    player INTEGER NOT NULL REFERENCES players (id),
    confirmed INTEGER NOT NULL DEFAULT 0,
    expires INTEGER NOT NULL
) WITHOUT ROWID;

-- Hashes, so that a leaked database logs nobody in.
CREATE TABLE tokens (
    hash TEXT PRIMARY KEY,
    player INTEGER NOT NULL REFERENCES players (id),
    created INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE boards (
    -- The game's ID for the scenario exactly as played, which includes the simulation's version.
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL CHECK (unit IN ('percent', 'points')),
    scene TEXT NOT NULL,
    duration INTEGER NOT NULL,
    created INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    board TEXT NOT NULL REFERENCES boards (id),
    player INTEGER NOT NULL REFERENCES players (id),
    score REAL NOT NULL,
    format INTEGER NOT NULL,
    created INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    -- The one run of this player that the board shows.
    best INTEGER NOT NULL DEFAULT 0,
    replay BLOB NOT NULL
);
CREATE INDEX runs_shown ON runs (board, score DESC, created) WHERE best = 1;
CREATE INDEX runs_player ON runs (player, board);
