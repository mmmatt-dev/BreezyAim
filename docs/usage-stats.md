# Usage stats

BreezyAim counts how many people play, on which systems and versions, and which features and scenarios they use. That shows what is worth working on. The counts are anonymous, and on unless a player turns them off.

## Turning them off

Set **Settings > Interface > Usage stats** to **Off**, or run `./aim settings --usage_stats=off`. The game says that usage stats are on the first time it opens, with a **Turn off** button, and counts nothing before that. If a link or a shared file opened the game, that can come first, and the notice waits for the next time. Resetting settings keeps your usage stats choice. While they're off, nothing is counted or sent, and what was waiting to be sent is forgotten.

The game also sends nothing when `DO_NOT_TRACK=1` is set, without a window, or in a copy that you built yourself. `AIM_SERVER` makes your own build report to that server. The browser version and the website follow Global Privacy Control and Do Not Track.

## What is sent

A report looks like this:

```json
{
  "version": "0.2.7",
  "system": "linux",
  "first": ["day", "week"],
  "features": { "settings": [2, 1], "watch-replay": [1, 0] },
  "scenarios": { "snapglide": [5, 1], "own": [2, 1] }
}
```

Each count is how many times something was used, then whether this is its first mention that day. `first` says that this is the computer's first report of the day, week or month, or its first ever (`new`).

There is no ID in it, not even a random one. The game works out for itself what is a first and the server only adds up, so two reports can't be tied to the same player. A report has no names of your own scenarios, only `own`, and no runs, scores, settings or login. It leaves out the login even if you have one.

The game notes counts in `usage.json` on this computer. It sends them when it opens and after its window closes, never during a run. If a report doesn't arrive, the counts go with the next one. The browser version sends them whenever it returns to the scenario list, because a tab can close without a word. Without a connection it keeps them for the next visit.

## What the server keeps

One table of totals for each day, in `server/migrations/0008_usage.sql`: how many people and how many uses, for each feature, scenario, system, version and page. It doesn't store the reports, when they came or IP addresses. Cloudflare handles the address of each request, as any host does, and the server uses it for a moment to limit how many reports come from one place.

Pages of the website count that they were opened, as `home`, `leaderboards` or `replay`, without which run, player or group it was. Clicks on a download button count too. Cloudflare Web Analytics adds visitors, countries and referrers, without cookies, on the pages that allow its script.

## Seeing them

`/stats` on the server shows the totals to its admins, the Discord IDs in `ADMINS`. It asks for a Discord login, which creates no account and opens nothing else. It lasts 30 days, or until **Log out**.

Keep in mind what the numbers can't say:

- Someone who plays on two computers, or in the browser and the installed game, counts twice.
- Clearing the browser's data makes a visitor new again.
- Anyone can send made-up reports. Limits keep one place from sending many, but the numbers aren't proof of anything.
- Someone who is offline counts on the day that their report arrives.

## Adding something to count

Call `g.use("name")` where it's used and add the same name to `FEATURES` in `server/src/usage.ts`. A test compares the two. The server ignores names that it doesn't know. Describe anything beyond a count in this file and `server/public/privacy.html` first.
