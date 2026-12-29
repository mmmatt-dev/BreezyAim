# Accounts and privacy

You don't need an account to play. Runs, scores and settings are saved on your computer, and stay there whatever happens to an account. The game also sends [anonymous usage stats](usage-stats.md), which you can turn off. An account only says who you are. Joining the [online leaderboards](leaderboards.md) is a separate choice.

Open the **Leaderboard** tab in the scenario browser to log in. **Account** then appears at the bottom of it, where you can join or leave the leaderboards, hide your name, see and delete your scores, export your data or delete your account. The website has the same explanation for players at `/privacy`.

All of this works the same in the [browser version](playing.md#in-a-browser). "This computer" then means that browser, which has its own runs and its own login. **Export** downloads one `.zip` there.

## What goes where

| | On the server | Public |
|---|---|---|
| Not logged in | Nothing about you. [Usage stats](usage-stats.md) only add to totals | Nothing |
| Logged in | Discord or Steam ID, display name there, when the account and its logins began, hashes of logins, your choices, uploads in the last hour you uploaded | Nothing |
| Joined | Also your best three runs on each leaderboard, with their replays | Name or number, best score, when it was uploaded, and full replays with every input, the seed, sensitivity and FOV |
| Made the profile public | Also that choice | One page with the same scores, ranks and replays |
| Left | The same, kept for if you return | Nothing |
| Shared a group or a scenario of your own | Also the group or scenario | The same and your name or number, for anyone with the link |

The second and third best runs aren't listed, but anyone with a link to one can watch it. Settings, details of the computer and when the run was played are removed from a replay before it is sent.

A better run can push out the third best. The server then deletes that replay, but remembers its ID and leaderboard so that an old link can lead to your best run there. Others only see that while you take part. It goes when you delete that score or the account, and an export has it.

**Hide name** shows `Player` and a number. The number stays the same, so someone who saw it beside your name can still recognise you.

## Joining

The button under a leaderboard is always the next step: a Discord or Steam login, then **Join leaderboards**. **Account** is beside it once you're logged in, whether you join or not. Joining there takes one click and uploads your saved and future personal bests. The lines above the button say so.

Under **Account** you can choose **Join with new runs** instead. Then only runs finished after joining on this computer count. If you join on one computer and log in on another, the second one also starts from that moment, so it never publishes its history by itself.

A run is uploaded only if the server says you take part, this computer has that choice saved and the run is one it covers. The game asks the server again just before it sends a replay, in case you left elsewhere.

## Public profile

Under **Account > Public profile**, or with `./aim account --profile`, a player who is on the leaderboards can get a page at `/players/ID`. It's off until they turn it on, for existing players too, because gathering someone's scores on one page is more than each leaderboard shows. The page has their best score on each leaderboard, its rank and its replay, and leaderboard entries link to it. It never has second bests, local runs, login details or when they joined.

- The address uses the player's number, so it survives a new name. **Hide name** hides it there too.
- A score that is deleted or hidden by a moderator is gone from the page as well, and the next best takes its place if the leaderboard shows one.
- Without a profile, after leaving the leaderboards, while banned and after deleting the account, the address gives the same "no public profile" answer. Joining again brings a public profile back.
- When two accounts merge, the profile of the one that stays keeps its address. The other address stops working. If the other account had scores but no public profile, the profile is turned off, so that its scores don't appear there unasked.
- Search engines are asked not to list profiles. Chat apps can keep a preview they already made.

## Shared scenarios and groups

A link to a [scenario of your own](scenario-groups.md#sharing-a-scenario) or a [group with one in it](scenario-groups.md#sharing-a-group) needs an account but not the leaderboards, because the player makes each one. Its page shows the player's name, or the number if they hide it. Links to built-in scenarios need no account and store nothing. `./aim my-links` lists the rest. Leaving the leaderboards doesn't take them down, but **Stop sharing link** does. Deleting the account deletes them. An export has them, and merging two accounts keeps every link working.

## Leaving, deleting and exporting

- **Turn off** stops uploads at once, even offline. The server hides your scores and replays but keeps them. If it can't be reached, the page says that they are still public, and the game tries again the next time it opens or when you log out. If you log out while it still can't be reached, the page says so, and you have to log in again to turn them off.
- **Delete** removes all your runs and replays on that leaderboard, so that an older score doesn't take the place of the one you deleted. The server remembers the score to beat. No computer or version of the game can upload the same or a lower one, but a better one goes up as usual if you still take part. **Restore** forgets it, and your saved best can go up again.
- **Export** saves `account.json`, your replays and your shared groups and scenarios in a new folder in your downloads. If any part fails, it leaves nothing behind.
- **Delete account** removes the player, logins, scores, choices, replays, shared groups and shared scenarios. Logging in the same way later starts a new, empty one that hasn't joined.
- An upload that is still arriving when you do any of these is refused.

Copies that others have downloaded can't be taken back, and someone could upload such a copy as their own. Cloudflare can keep deleted database records in backups for up to 30 days. If a moderator hid a run or banned an account, deleting it leaves only a hash, so that it can't come straight back. Banned players can still export and delete everything.

## Commands

```sh
./aim login --with steam                       # or discord, the default
./aim link steam [--merge]                     # add a login to this account
./aim unlink steam
./aim account --name-from steam                # which login the name comes from
./aim account                                  # who is logged in and what is shared
./aim account --anonymous                      # hide the name. --anonymous=false shows it again
./aim account --profile                        # a public page with your scores. --profile=false turns it off
./aim join-leaderboards [--saved]
./aim leave-leaderboards
./aim my-scores
./aim delete-score --scenario "NAME" [--restore]
./aim delete-score --all
./aim export-account
./aim delete-account "ACCOUNT NAME"
./aim logout --everywhere
```

Agents have the same as MCP tools, with underscores. `delete_account` needs the account's exact name and [the player's approval](#agents-and-deleting-an-account).

## Accounts from before the choice

Logging in used to start uploads. After the upgrade those accounts count as **not joined**:

- Scores that were already public stay up, because the player agreed to that.
- Nothing new is accepted, from any version of the game, until the player joins. Old versions keep playing and saving runs, but have to be updated to join.
- Choosing **Join** keeps the old scores. Joining and then turning it off hides them. They can be deleted without joining.

## How it works

`server/src/account.ts` has what players can do with their own data, and `server/src/runs.ts` what happens to runs. `src/account.blood` has the game's side and `src/account_page.blood` the page.

- `players.leaderboards` is NULL (not chosen), 1 or 0. `chosen` is when it last changed, which tells other computers that it is a new choice. Later features should get a choice of their own instead of using this one, as `players.profile` is for profiles (`server/src/profile.ts`).
- `deleted_scores` has the score to beat. `refused_runs` and `banned_logins` have the hashes that moderation leaves behind.
- Replay files and database rows can't be deleted in one step. A file is listed in `trash` before its run is stored and again before it goes, and later requests delete what is left over.
- The game keeps its copy of the choice in its `online` folder, for one login. A login that the server no longer accepts is forgotten.

### Sessions in the browser version

The installed game keeps a token that lasts until the player logs out. A web page shouldn't hold one, so the browser version gets a session instead (`server/src/sessions.ts`):

- The token is in an `HttpOnly`, `SameSite` cookie that no script can read. The game only gets the session's ID, a hash of that token, and sends it in the `X-BreezyAim-Session` header. The server wants both, so another site can't make requests as the player, and the ID is worthless without the cookie.
- It lasts 90 days from the last time the game asked about the account. `tokens.expires` says when it ends, and is NULL for the installed game.
- The login opens in a window of its own at `/login/web`. The page there puts a one-time ticket in another cookie, tells the game on a `BroadcastChannel` that it's done, and closes. Only the browser that logged in, with the game that started it, can redeem that ticket. Adding a login goes the same way.
- After an expired session or **Log out everywhere** elsewhere, the game says that the login has ended and asks for a new one. Runs stay.
- Logging out offline forgets the session in the browser at once. The server's side of it, useless without the ID, goes at the next login or when it expires.
- Tabs share the login, so logging out in one counts for all of them.

## Several logins

Players log in with Discord or Steam. Under **Account > Logins** they can add the other one, so that either gets them into the same account, and choose which name to show. The last login can't be removed.

- To add a login, the game first tells the server which account it is for (`POST /api/link`). The browser then proves who the player is with the other provider, and only the same game with that account's token can redeem it (`POST /api/links`). Names are never matched, and a link that someone sends you can't add your login to their account by itself.
- If the login already has an account, the player is asked before the two are merged. The best three runs on each leaderboard stay, and so does the higher score to beat after a deletion. The other account and its logins on other computers end.
- A merge never makes something public. If the other account hid its name, this one hides it too. If it had scores but no public profile, this one's is turned off. If it had left the leaderboards with scores on the server, this one leaves as well.
- Banned accounts can't add, remove or merge logins.
- Admins are recognised by Discord ID only.

`server/src/providers.ts` has the providers and `server/src/links.ts` the rest. Another provider needs an entry in `PROVIDERS` and buttons in the game.

Steam uses [OpenID 2.0](https://steamcommunity.com/dev). The game doesn't have to be on Steam. Steam is asked about every answer that a browser brings back, and then for the player's name, which takes a [Steam Web API key](https://steamcommunity.com/dev/apikey). If the game is sold there one day, [session tickets](https://partner.steamgames.com/doc/features/auth) could replace the browser.

## Agents and deleting an account

Over MCP, `delete_account` asks the player in their own app, with [elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation). Only **Delete account** deletes anything. An app that can't ask is refused, and the player can still delete the account in the game. `src/approval.blood` does this, and one question can cover several things if a later tool needs that.

Tested on 29 December 2026: Claude Code 2.1.358 and Codex 0.180.0 show the question. Antigravity 1.6.5 says it can, but [cancels it without showing it](https://github.com/google-antigravity/antigravity-cli/issues/2191), so nothing is deleted there until that is fixed.

The command line has no such question. An agent that can run `aim delete-account` in a shell only has to know the account's name.
