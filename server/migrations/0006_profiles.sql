-- Whether the player has a public page with all their leaderboard scores. A choice of its own, so nobody has one until they ask for it.
ALTER TABLE players ADD COLUMN profile INTEGER NOT NULL DEFAULT 0;
