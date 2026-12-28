-- Old Workers can still write inline files during deployment. After copying a
-- file to R2, set its key and replace the NOT NULL blob with zero bytes.
ALTER TABLE runs ADD COLUMN replay_key TEXT;
