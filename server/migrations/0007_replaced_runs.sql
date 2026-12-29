-- Runs that went because their player had better ones, so that a link to one can lead to the player's best instead of nowhere.
-- Nothing else is kept about them, and these go with the player's scores or account.
CREATE TABLE replaced_runs (
    id TEXT PRIMARY KEY,
    player INTEGER NOT NULL REFERENCES players (id),
    board TEXT NOT NULL REFERENCES boards (id)
) WITHOUT ROWID;
CREATE INDEX replaced_runs_player ON replaced_runs (player, board);
