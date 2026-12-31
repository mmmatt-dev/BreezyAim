# Online leaderboards

This is a prototype, hosted at https://breezyaim.com. `AIM_SERVER` points the game at another server.

In the scenario browser of the installed game or the [browser version](playing.md#in-a-browser), select **Leaderboard** beside **Your runs**. Rankings match the selected scenario and its exact settings. Scroll with the mouse wheel to see the whole top 100. Use **Watch** to verify and open a replay, the chain beside it to copy a link to the [replay's page](#links-to-replays), or **Refresh** to check for new scores. You can watch without logging in. On the results screen, switch between **Your runs** and **Leaderboard** in the right panel.

Choose **Discord login** under a leaderboard and authorize BreezyAim in a browser on the same computer. The browser returns to the game through a temporary local connection. In the browser version, the login opens in a new window that closes when it's done. There is no code to confirm. Logging in makes nothing public. To take part, choose **Join leaderboards** in the same place. Your saved personal bests upload at once and new ones as you play, and anyone can see them with their full replays. Under **Account** you can instead join with new runs only, hide your name, delete scores or leave. [Accounts and privacy](accounts.md) explains each of these.

- The run is saved on your computer first and uploaded in the background, so you can go straight into the next one.
- The results screen shows your rank, or that your earlier best still stands. If the upload fails, the run stays saved. The game checks your bests again the next time you open it.
- Only runs that you play to the end count. Restarted runs, aimbot runs, simulations and replays you watch are never sent.
- Scenarios and settings without a leaderboard stay on your computer.
- Closing the game lets a waiting upload finish without keeping the window open. Closing a browser tab stops it, and the game tries again the next time you open it.

Unless you have joined, nothing is submitted. If you logged in before joining became a separate choice, your public scores are still up, but new ones wait until you [choose](accounts.md#accounts-from-before-the-choice).

```sh
./aim login                               # check the matching code in the browser
./aim join-leaderboards                   # new personal bests become public
./aim leaderboard                         # list them
./aim leaderboard --scenario "NAME"       # the top 100
./aim player PLAYER_ID                    # a public profile, by ID or link
./aim play-online "NAME"                  # one run, exactly as it is ranked
./aim watch-online RUN_ID
```

The server's address opens a page about the game. `/leaderboards` there has the same leaderboards. Pick a scenario, then its difficulty. If several have the same name, the newest comes first. **Watch** beside a run plays its replay in the [replay viewer](playing.md#watching-in-a-browser), and **Open in app** opens it in the installed game. **Copy link** copies the address of its page. `/download` has the game for Windows, Mac and Linux, and `/play/` has the browser version. Agents have these commands as MCP tools too. `/s/…` and `/g/…` are the pages of [shared scenarios and groups](scenario-groups.md#links).

`/players/ID` is the page of a player who made their [profile public](accounts.md#public-profile), and names on the leaderboards link to it. It can be searched, filtered by difficulty and sorted by rank, date or scenario. `/api/players/ID` has the same as JSON. Ranks below 100 show as `100+`, because leaderboards list 100 runs.

A submitted run is public. Its replay has your inputs, seed, sensitivity and FOV. Your settings, computer and the time you played are removed first. The server stores your Discord ID and display name, and nothing else from there.

## Links to replays

Every run on a leaderboard has a page, `/replay/RUN_ID`. `?t=12.5` starts it at 12.5 seconds. [Watching in a browser](playing.md#watching-in-a-browser) has what players can do there. The older addresses `/replay/?run=RUN_ID` and `/play/?replay=RUN_ID` lead to it.

A link always shows the same run, so what becomes of the run decides what becomes of the link:

- **Beaten by the same player, but still in their best three:** the replay plays, and the page links to the better run.
- **Beaten and no longer kept:** the page says so and offers the player's best on that leaderboard. For this the server remembers the run's ID, player and leaderboard, and nothing else (`replaced_runs`).
- **Hidden, or its player was banned, left or deleted the score:** the page says that the replay isn't available, without saying why. If the run or player comes back, so does the link, except after deleting.

The page, its preview in chats, the details at `/api/runs/RUN_ID/about` and the replay itself ask the same question every time, `VISIBLE` in `server/src/runs.ts`. Use it for anything new that shows a run. Pages aren't cached or listed in searches, so taking a run down works at once. Chats can keep a preview they already made.

## Keeping requests down

The whole top 100 comes in one request, so scrolling sends none. The game keeps each leaderboard for five minutes, and asks for the list of leaderboards once a session unless a scenario is missing from it. **Refresh** or a new best loads one again sooner.

A profile takes one request to the Worker and one batch of two indexed D1 queries: the player's best runs with their ranks, and the names of the leaderboards. Counting a rank stops after 100 runs, so popular leaderboards don't make it dearer. Filtering and sorting happen in the browser, and every link preview uses the same picture, `public/img/profile.png`.

## What the server accepts

Anyone can write a program that talks to a public server, and any key hidden in the game could be taken out of it. So the server doesn't try to recognise the game. It only does things that are no use for anything else:

- One address can make about 300 requests a minute in each of Cloudflare's locations. A home's IPv6 addresses count as one. Past that, the server answers without touching the database or the bucket.
- Uploads need a login that has joined the leaderboards, and each player can send 60 an hour. Past that, an upload writes nothing.
- A file must be a whole, undamaged replay of at most 256 KB, from a finished run that the aimbot didn't touch.
- It must be of a scenario that an admin published, with the same settings.
- It must beat any score that the player deleted there.
- It must not be on the server already.
- Only a personal best is stored, and only the best three for each player and leaderboard.

- A [scenario group](scenario-groups.md#sharing-a-group) that a player makes a link to must be a group of at most 512 KB. A [scenario](scenario-groups.md#sharing-a-scenario) can be at most 64 KB, and the same one again is stored once. Both count towards the 60 an hour, and each player can have 50 links of each kind. Links to built-in scenarios are never uploaded.

It doesn't simulate runs, so a made-up score can get in. The game does simulate each replay before showing it and refuses one that doesn't match its score.

## Moderating

Players whose Discord ID is in `ADMINS` can use these:

```sh
./aim publish latest              # open a leaderboard for this run's scenario and settings
./aim check-board "NAME"          # simulate the top 100 and list wrong scores
./aim hide RUN_ID                 # the player's next best takes its place
./aim hide LINK_ID                # the end of a link to a group or a player's scenario, to take it down
./aim ban PLAYER_ID               # their runs and links
./aim hide RUN_ID --restore       # both can be undone
```

`check-board` finds made-up scores, but not a program that plays well. Watch those yourself. Publishing puts the scenario's definition online, so only publish ones that you may share.

A scenario's ID includes the simulation's version, so a change to scoring starts new leaderboards and leaves the old ones as they were.

## Hosting

`server/` is a Cloudflare Worker with scores, replay keys and links to scenarios and groups in D1. The Worker checks visibility before streaming a file from the private `breezyaim-replays` R2 bucket, which also has shared groups under `groups/` and scenarios under `scenarios/`. It needs a Cloudflare account with R2 enabled and a Discord application. Use [a name and logo of your own](../TRADEMARKS.md#forks-and-hosted-services) for a public one.

1. In `server/`, run `npm ci` and `npx wrangler login`. Create the buckets with `npx wrangler r2 bucket create breezyaim-replays` and the same for `breezyaim-releases`, then run `npx wrangler deploy`. This creates the database and prints the server's address.
2. Create an application in the [Discord developer portal](https://discord.com/developers/applications). Under OAuth2, add the redirect `https://YOUR-ADDRESS/login/discord`.
3. In `wrangler.jsonc`, set `DISCORD_CLIENT_ID` to the application's client ID and `ADMINS` to your own Discord user ID. To copy that, turn on Developer Mode in Discord and right-click your name.
4. Run `npx wrangler secret put DISCORD_CLIENT_SECRET` and paste the client secret there. Never put it in a file that is committed.
5. Run `npx wrangler d1 migrations apply DB --remote`, then `npx wrangler deploy` again.

The releases bucket has the downloads, the browser version at `/play/` and the replay viewer at `/replay/`, which **Watch** on the website needs. To fill in the last two, install Binaryen for `wasm-opt`, then run `python3 tools/web.py --no-serve --fallback` and `python3 tools/release.py web` from the project folder. [Releasing a version](development.md#releasing-a-version) adds the downloads. Your own copy of the game also needs your own `UPDATE_KEY`, from `python3 tools/release.py key`.

To use your server, start the desktop game with `AIM_SERVER=https://YOUR-ADDRESS`. It has to use HTTPS, except on your own computer. The browser version always uses the site it came from. Your server gets the [usage stats](usage-stats.md) of games that use it, shown to its admins at `/stats`. Change `public/privacy.html`, which describes the official server.

### Stopping floods before the Worker

The Worker's own limit saves the database and buckets, but Cloudflare still counts each request that it refuses. A rate limiting rule on your domain stops those first. In the Cloudflare dashboard, open the domain, then **Security > Security rules**, and create a rate limiting rule. A free domain can have one:

- **If** (edit the expression): `starts_with(http.request.uri.path, "/")`
- **Counting** by IP address, 100 requests in 10 seconds
- **Then** block, for 10 seconds

It only covers your domain, not the `workers.dev` address.

### Upgrading an existing leaderboard

Before upgrading a server that offered Steam login, make sure every Steam player has linked Discord. Run this query in D1 while the previous version is still available. If the result is nonzero, keep that version running until those players have linked Discord.

```sql
SELECT count(*) FROM identities s WHERE s.provider = 'steam'
  AND NOT EXISTS (SELECT 1 FROM identities d WHERE d.player = s.player AND d.provider = 'discord');
```

Pause logins during the upgrade. Migration `0010_retire_steam.sql` checks again and stops if anyone would lose access. It removes Steam identities and pending Steam links, keeping Discord accounts, scores and replays. Players who used a Steam name are shown by number until they choose to show their Discord name. Deploy the Discord-only Worker and remove the old `STEAM_API_KEY` secret before reopening logins.

From `server/`, create the private replay bucket, apply `npx wrangler d1 migrations apply DB --remote`, then run `npx wrangler deploy`. Once the new Worker serves all traffic, run `node migrate-replays.mjs --remote`. It copies one replay at a time, including hidden runs, and reads it back before clearing the D1 bytes. Downloads still work during the move. You can rerun the command after an interruption. Once files move, keep a Worker version that understands R2.

Migration `0006_profiles.sql` adds public profiles, off for everyone. Apply it before deploying the Worker that needs it. The same goes for `0007_replaced_runs.sql`, which remembers where [links to replays that are gone](#links-to-replays) should lead, and for `0008_usage.sql`, which holds the totals of [usage stats](usage-stats.md).

Migration `0009_sessions.sql` lets logins expire, for [the browser version's sessions](accounts.md#sessions-in-the-browser-version). Apply it before deploying the Worker that needs it, and deploy that Worker before or right after putting the new browser version online, which can't log in without it.

### The official server

`wrangler.jsonc` is for your own copy. The **Website** workflow [deploys the official server](development.md#releasing-a-version). To do it by hand, its database and Discord IDs are in `~/.config/breezyaim/server.json` on the maintainer's computer. There, use `npm run live -- deploy` instead of `npx wrangler deploy`, and the same for other Wrangler commands, such as `npm run live -- d1 migrations apply DB --remote`.

Accounts are separate from how players log in. See [accounts and privacy](accounts.md).

## Working on it

```sh
cd server
npm ci
cp .dev.vars.example .dev.vars
npm test          # the real Worker and database, with a stand-in for Discord
npm run check     # types
npm run dev       # http://localhost:8787
```

To log in to the local server, add `http://localhost:8787/login/discord` to the Discord application's redirects and fill in `.dev.vars`.
