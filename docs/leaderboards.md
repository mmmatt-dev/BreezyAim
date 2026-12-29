# Online leaderboards

This is a prototype, hosted at https://breezyaim.com. `AIM_SERVER` points the game at another server.

In the desktop scenario browser, select **Leaderboard** beside **Your runs**. Rankings match the selected scenario and its exact settings. Scroll with the mouse wheel to see the whole top 100. Use **Watch** to verify and open a replay or **Refresh** to check for new scores. You can watch without logging in. On the results screen, switch between **Your runs** and **Leaderboard** in the right panel.

Choose **Log in with Discord** and authorize BreezyAim in a browser on the same computer. The browser returns to the game through a temporary local connection. There is no code to confirm. Signing in automatically uploads your saved personal best for each published setup if it beats your online score or you have no score there. New personal bests upload as you play. Your scores and replays are public under your Discord name. The login screen says so before anything opens. Choose **Log out** to stop.

- The run is saved on your computer first and uploaded in the background, so you can go straight into the next one.
- The results screen shows your rank, or that your earlier best still stands. If the upload fails, the run stays saved. The game checks your bests again the next time you open it while signed in.
- Only runs that you play to the end count. Restarted runs, aimbot runs, simulations and replays you watch are never sent.
- Scenarios and settings without a leaderboard stay on your computer.
- Closing the game lets a waiting upload finish without keeping the window open.

While you're logged out, nothing is submitted. If you signed in before automatic uploads of saved personal bests were introduced, log out and back in to enable them.

```sh
./aim login                               # check the matching code in the browser
./aim leaderboard                         # list them
./aim leaderboard --scenario "NAME"       # the top 100
./aim play-online "NAME"                  # one run, exactly as it is ranked
./aim watch-online RUN_ID
```

The server's address opens a page about the game. `/leaderboards` there has the same leaderboards. Pick a scenario, then its difficulty. If several have the same name, the newest comes first. **Watch** beside a run plays its replay in the [replay viewer](playing.md#watching-in-a-browser), and **Open in app** opens it in the installed game. `/download` has the game for Windows, Mac and Linux, and `/play/` has the browser version. Agents have these commands as MCP tools too. `/replay/?run=RUN_ID` is a link to any run on a leaderboard, and `&t=12.5` starts it at 12.5 seconds. Older links to `/play/?replay=RUN_ID` lead there too. `/g/ID` is the page of a [shared group](scenario-groups.md#links).

A submitted run is public. Its replay has your inputs, seed, sensitivity and FOV. Your settings, computer and the time you played are removed first. The server stores your Discord ID and display name, and nothing else from Discord.

## Keeping requests down

The whole top 100 comes in one request, so scrolling sends none. The game keeps each leaderboard for five minutes, and asks for the list of leaderboards once a session unless a scenario is missing from it. **Refresh** or a new best loads one again sooner.

## What the server accepts

Anyone can write a program that talks to a public server, and any key hidden in the game could be taken out of it. So the server doesn't try to recognise the game. It only does things that are no use for anything else:

- Uploads need a login, and each player can send 60 an hour.
- A file must be a whole, undamaged replay of at most 256 KB, from a finished run that the aimbot didn't touch.
- It must be of a scenario that an admin published, with the same settings.
- Only a personal best is stored, and only the best three for each player and leaderboard.

- A [scenario group](scenario-groups.md#sharing-a-group) that a player makes a link to must be a group of at most 512 KB. It counts towards the 60 an hour, and each player can have 50 links.

It doesn't simulate runs, so a made-up score can get in. The game does simulate each replay before showing it and refuses one that doesn't match its score.

## Moderating

Players whose Discord ID is in `ADMINS` can use these:

```sh
./aim publish latest              # open a leaderboard for this run's scenario and settings
./aim check-board "NAME"          # simulate the top 100 and list wrong scores
./aim hide RUN_ID                 # the player's next best takes its place
./aim hide GROUP_ID               # the end of a group's link, to take it down
./aim ban PLAYER_ID               # their runs and group links
./aim hide RUN_ID --restore       # both can be undone
```

`check-board` finds made-up scores, but not a program that plays well. Watch those yourself. Publishing puts the scenario's definition online, so only publish ones that you may share.

A scenario's ID includes the simulation's version, so a change to scoring starts new leaderboards and leaves the old ones as they were.

## Hosting

`server/` is a Cloudflare Worker with scores, replay keys and group links in D1. The Worker checks visibility before streaming a file from the private `breezyaim-replays` R2 bucket, which also has the shared groups under `groups/`. It needs a Cloudflare account with R2 enabled and a Discord application.

Before deploying, run `npx wrangler r2 bucket create breezyaim-replays` after logging in from `server/`. For downloads of the game, also create `breezyaim-releases`. Otherwise remove just the `RELEASES` entry in `wrangler.jsonc`.

1. In `server/`, run `npm ci`, `npx wrangler login` and `npx wrangler deploy`. This creates the database and prints the server's address.
2. Create an application in the [Discord developer portal](https://discord.com/developers/applications). Under OAuth2, add the redirect `https://YOUR-ADDRESS/login/discord`.
3. In `wrangler.jsonc`, set `DISCORD_CLIENT_ID` to the application's client ID and `ADMINS` to your own Discord user ID. To copy that, turn on Developer Mode in Discord and right-click your name.
4. Run `npx wrangler secret put DISCORD_CLIENT_SECRET` and paste the client secret there. Never put it in a file that is committed.
5. Run `npx wrangler d1 migrations apply DB --remote`, then `npx wrangler deploy` again.

[Releasing a version](development.md#releasing-a-version) fills the releases bucket. Your own copy of the game also needs your own `UPDATE_KEY`, from `python3 tools/release.py key`.

### Upgrading an existing leaderboard

From `server/`, create the private replay bucket, apply `npx wrangler d1 migrations apply DB --remote`, then run `npx wrangler deploy`. Once the new Worker serves all traffic, run `node migrate-replays.mjs --remote`. It copies one replay at a time, including hidden runs, and reads it back before clearing the D1 bytes. Downloads still work during the move. You can rerun the command after an interruption. Once files move, keep a Worker version that understands R2.

### The official server

`wrangler.jsonc` is for your own copy. The **Nightly** workflow [deploys the official server](development.md#releasing-a-version). To do it by hand, its database and Discord IDs are in `~/.config/breezyaim/server.json` on the maintainer's computer. There, use `npm run live -- deploy` instead of `npx wrangler deploy`, and the same for other Wrangler commands, such as `npm run live -- d1 migrations apply DB --remote`.

Accounts are separate from how players log in. To add Steam, give `server/src/login.ts` a second provider and store its accounts in `identities`.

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
