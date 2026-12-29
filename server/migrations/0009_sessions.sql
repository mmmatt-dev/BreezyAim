-- A login of the browser version ends after a while without use. NULL for the installed game, whose logins last until they are ended.
ALTER TABLE tokens ADD COLUMN expires INTEGER;
CREATE INDEX tokens_expires ON tokens (expires) WHERE expires IS NOT NULL;
