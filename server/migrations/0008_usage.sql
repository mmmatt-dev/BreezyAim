-- Anonymous totals for each day: how often something was used, and by how many. No row is about one person, and nothing here says who
-- sent a report. See docs/usage-stats.md.
CREATE TABLE usage (
    day TEXT NOT NULL,
    -- active, system, version, feature, scenario or page.
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    -- Reports that were the first of the day to mention it.
    people INTEGER NOT NULL,
    uses INTEGER NOT NULL,
    PRIMARY KEY (day, kind, name)
) WITHOUT ROWID;
