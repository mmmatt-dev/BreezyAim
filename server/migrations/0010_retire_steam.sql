-- Resolve any Steam-only accounts before upgrading. Abort rather than orphaning their scores.
CREATE TABLE require_discord_login (missing INTEGER CHECK (missing = 0));
INSERT INTO require_discord_login
SELECT count(*) FROM identities s WHERE s.provider = 'steam'
    AND NOT EXISTS (SELECT 1 FROM identities d WHERE d.player = s.player AND d.provider = 'discord');
DROP TABLE require_discord_login;

-- Don't expose a different public name without the player's permission.
UPDATE players SET name_from = 'discord', name = coalesce(d.name, 'Player ' || players.id), anonymous = 1
    FROM identities d WHERE d.player = players.id AND d.provider = 'discord' AND players.name_from = 'steam';
DELETE FROM logins WHERE provider = 'steam';
DELETE FROM identities WHERE provider = 'steam';
