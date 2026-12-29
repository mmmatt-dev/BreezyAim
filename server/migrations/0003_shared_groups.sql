-- Scenario groups that players made a link to. The files are in the replay bucket under groups/.
CREATE TABLE shared_groups (
    -- Random, so that a link can only be found by being given it.
    id TEXT PRIMARY KEY,
    player INTEGER NOT NULL REFERENCES players (id),
    -- The ID in the file. Sharing the same group again keeps its link.
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    file_key TEXT NOT NULL,
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    UNIQUE (player, source)
) WITHOUT ROWID;
