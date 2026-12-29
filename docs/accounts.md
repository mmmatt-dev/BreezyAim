# Accounts and privacy

You don't need an account to play. Runs, scores and settings are saved on your computer, and stay there whatever happens to an account. An account only says who you are. Joining the [online leaderboards](leaderboards.md) is a separate choice.

Select **Account** at the top of the scenario browser to log in, join or leave the leaderboards, hide your name, see and delete your scores, export your data or delete your account. The website has the same explanation for players at `/privacy`.

## What goes where

| | On the server | Public |
|---|---|---|
| Not logged in | Nothing | Nothing |
| Logged in | Discord ID, display name, when the account and its logins began, hashes of logins, your choices, uploads in the last hour you uploaded | Nothing |
| Joined | Also your best three runs on each leaderboard, with their replays | Name or number, best score, when it was uploaded, and full replays with every input, the seed, sensitivity and FOV |
| Left | The same, kept for if you return | Nothing |

The second and third best runs aren't listed, but anyone with a link to one can watch it. Settings, details of the computer and when the run was played are removed from a replay before it is sent.

**Hide name** shows `Player` and a number. The number stays the same, so someone who saw it beside your name can still recognise you.

## Joining

The button under a leaderboard is always the next step: **Log in with Discord**, then **Join leaderboards**, then **Account**. Joining there takes one click and uploads your saved and future personal bests. The lines above the button say so.

Under **Account** you can choose **Join with new runs** instead. Then only runs finished after joining on this computer count. If you join on one computer and log in on another, the second one also starts from that moment, so it never publishes its history by itself.

A run is uploaded only if the server says you take part, this computer has that choice saved and the run is one it covers. The game asks the server again just before it sends a replay, in case you left elsewhere.

## Leaving, deleting and exporting

- **Turn off** stops uploads at once, even offline. The server hides your scores and replays but keeps them. If it can't be reached, the page says that they are still public, and the game tries again the next time it opens.
- **Delete** removes all your runs and replays on that leaderboard, so that an older score doesn't take the place of the one you deleted. The server remembers the score to beat. No computer or version of the game can upload the same or a lower one, but a better one goes up as usual if you still take part. **Restore** forgets it, and your saved best can go up again.
- **Export** saves `account.json` and your replays in a new folder in your downloads. If any part fails, it leaves nothing behind.
- **Delete account** removes the player, logins, scores, choices and replays. Logging in with the same Discord account later starts a new, empty one that hasn't joined.
- An upload that is still arriving when you do any of these is refused.

Copies that others have downloaded can't be taken back, and someone could upload such a copy as their own. Cloudflare can keep deleted database records in backups for up to 30 days. If a moderator hid a run or banned an account, deleting it leaves only a hash, so that it can't come straight back. Banned players can still export and delete everything.

## Commands

```sh
./aim account                                  # who is logged in and what is shared
./aim account --anonymous                      # hide the name. --anonymous=false shows it again
./aim join-leaderboards [--saved]
./aim leave-leaderboards
./aim my-scores
./aim delete-score --scenario "NAME" [--restore]
./aim delete-score --all
./aim export-account
./aim delete-account "ACCOUNT NAME"
./aim logout --everywhere
```

Agents have the same as MCP tools, with underscores. `delete_account` needs the account's exact name, and its description tells agents to use it only when the player asked for exactly that.

## Accounts from before the choice

Logging in used to start uploads. After the upgrade those accounts count as **not joined**:

- Scores that were already public stay up, because the player agreed to that.
- Nothing new is accepted, from any version of the game, until the player joins. Old versions keep playing and saving runs, but have to be updated to join.
- Choosing **Join** keeps the old scores. Joining and then turning it off hides them. They can be deleted without joining.

## How it works

`server/src/account.ts` has what players can do with their own data, and `server/src/runs.ts` what happens to runs. `src/account.blood` has the game's side and `src/account_page.blood` the page.

- `players.leaderboards` is NULL (not chosen), 1 or 0. `chosen` is when it last changed, which tells other computers that it is a new choice. Later features should get a choice of their own instead of using this one.
- `deleted_scores` has the score to beat. `refused_runs` and `banned_logins` have the hashes that moderation leaves behind.
- Replay files and database rows can't be deleted in one step. A file is listed in `trash` before its run is stored and again before it goes, and later requests delete what is left over.
- The game keeps its copy of the choice in its `online` folder, for one login. A login that the server no longer accepts is forgotten.

## Adding Steam or another login

Nothing here is built yet, but `identities` already allows several logins for each player.

**Logging in.** Steam uses OpenID 2.0 rather than Discord's OAuth. The browser goes to `https://steamcommunity.com/openid/` and comes back with an address that the Worker must verify with Steam. That gives a SteamID, but no name. The name takes a server-side call to `GetPlayerSummaries` with a [Steam Web API key](https://steamcommunity.com/dev). The game's side of the login can stay as it is, apart from a choice of button. If the game is sold on Steam, it can skip the browser and send a [session ticket](https://partner.steamgames.com/doc/features/auth) for the Worker to verify.

**Without linking.** A Steam login and a Discord login are two players, with separate names, scores and choices. It works, but anyone who uses both appears twice.

**With linking.** Add **Link Steam** to the account page:

1. While logged in, start a login that is bound to the current player, so that it adds an identity instead of finding or creating a player. Never link by matching names.
2. If that login already belongs to another player, ask before merging. Keep the best three runs on each leaderboard and the higher score to beat, and end the other player's logins. Stay on the leaderboards only if the player confirms it. A ban on either applies to both.
3. Allow unlinking, but never the last login.
4. Let the player pick which name to show, because `players.name` currently follows the last login.

The export, deletion and ban code already covers every identity of a player. Admins are recognised by Discord ID only.

**Other logins.** An email link or a passkey would suit players who have neither account. Email means storing addresses and paying attention to delivery. A passkey stores no personal data, but a player who loses it needs another login to get back in.
