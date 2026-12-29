-- A player can have a login with each provider. Names come from the providers, and `name_from` says whose is shown.
ALTER TABLE identities ADD COLUMN name TEXT;
ALTER TABLE players ADD COLUMN name_from TEXT NOT NULL DEFAULT 'discord';
CREATE UNIQUE INDEX identities_once ON identities (player, provider);

-- A login that is being added to `player`, who asked for it from the game. The account is filled in once the browser is back.
ALTER TABLE logins ADD COLUMN link INTEGER NOT NULL DEFAULT 0;
ALTER TABLE logins ADD COLUMN provider TEXT;
ALTER TABLE logins ADD COLUMN account TEXT;
ALTER TABLE logins ADD COLUMN name TEXT;
