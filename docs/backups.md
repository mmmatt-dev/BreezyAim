# Backups and your data

Your runs, scenarios and settings are ordinary files on your computer. You can back them up, take them to another computer or keep them in a folder that you sync yourself. None of this needs an account or uploads anything. The game only sends runs or scenarios to our server if you [join the leaderboards or make a link](accounts.md#what-goes-where).

## Backing up

In the scenario browser, choose **Settings**, then **Your data**.

- **Back up everything** saves one `.breezybackup` file in **BreezyAim backups** in your downloads and opens that folder.
- **Back up without runs** saves a small file with your scenarios, groups, tuning and settings.

A minute of play takes about 10 KB, and there is no limit on the size of a backup. A USB stick in the FAT32 format can't hold a file above 4 GB, so format a stick for larger ones as exFAT. Each backup is a new file, and the game never deletes one. A backup in your downloads won't survive a broken drive, so copy it somewhere else.

A backup isn't encrypted. It says when you played and on what kind of computer, and can have the paths of your wall pictures. To show somebody a run, [share the replay](playing.md#sharing-a-replay) instead.

## Restoring

Choose **Restore a backup** and pick one, or drop the file on the page. You can also drop it on the scenario list. The game first shows what is new, what you already have and what differs. Nothing changes until you agree.

- **Runs** add up. One that you already have is skipped, so restoring twice changes nothing. A saved run is never replaced by a different one. If yours is damaged and the backup's is good, the damaged file is kept beside it with a name that ends in `.damaged`.
- **Everything else** that you don't have is added. Where the two differ, choose **Keep mine** or **Use backup's**. Before using the backup's, the game saves a backup of yours, without the runs, in the `backups` folder of your data.
- **Display settings and benchmarks** are left out at first, because they are about one computer. Choose **Add display settings** when you restore to the same one. Results in the benchmark history add up like runs, and none is ever replaced by a different one.

Settings count as one thing, so you get either all of yours or all of the backup's. If the backup has several [profiles](playing.md#settings-and-textures), that goes for each of them, by name, and ones that you don't have are added. Only usage stats that you turned off stay off. Your sensitivity, DPI, keys and colours go with you.

If the game or the computer stops halfway, nothing is lost. **Your data** then offers to finish. Restoring the same backup again does the same.

## Moving to another computer

1. On the old computer, choose **Back up everything**.
2. Take the file to the new one, on a USB stick for example.
3. On the new one, install the game and drop the file on the scenario list.

This works between Linux, Windows and macOS in any direction. Then log in again if you use the leaderboards, and choose your display settings and wall pictures. Check your sensitivity in a real run too, since a desktop's own mouse acceleration can differ.

Restored runs aren't uploaded to the leaderboards by themselves. **Add saved bests** on the Account page does that if you want it.

## In a browser

The [browser version](playing.md#in-a-browser) makes and restores the same files, so you can move between it and the desktop game in either direction. Click **Settings**, then **Files**. Your files never leave the browser: no server takes part in it.

- **Back up everything** and **Back up without runs** download a `.breezybackup` file. The browser can delete what it keeps, for example when you clear the site's data, so make one now and then.
- **Restore a backup** first shows what is new, what you have already and what differs, as on a desktop. You can also drop the file on the page or on the game.
- Display settings and benchmarks from a desktop backup are left out. They are about that computer. Between two browsers you can tick **Also restore display settings**. Pictures on your walls aren't in a backup, so choose them again.
- If you choose **Use backup's**, what you had is listed under **Kept from before a restore**, where you can restore, download or delete it.
- Close other tabs with the game first. A restore doesn't start while one is open, because that game would save its own settings over yours.
- If the browser runs out of room or the page closes halfway, what was restored so far stays. The page says so, and restoring the same backup again finishes it.

A scenario that you added on the Files page is only in a backup once you have pressed **Play**, because the game imports it then.

## What is in a backup

| Part | What it has | Restored unless you ask |
|---|---|---|
| `runs` | Every replay, byte for byte, and the scenarios as they were played | Yes |
| `scenarios` | Scenarios that you made, imported or saved as a copy | Yes |
| `tuning` | The speed, size and so on that you last used for each scenario | Yes |
| `groups` | Your scenario groups and their order | Yes |
| `settings` | Aim, keys, colours and sounds of every profile, replay shortcuts and presets | Yes |
| `computer` | Display mode, monitor, FPS limit and presets, VSync, tearing and the paths of wall pictures, from the profile in use | No |
| `benchmarks` | Performance results with their [history](benchmarks.md#history), baselines and logged freezes | No |

These are never in one: logins, account choices, uploads on their way, [usage counts](usage-stats.md), downloaded updates, temporary files, shared replays, damaged runs that were moved aside, other backups and the pictures themselves. The game only takes files that it knows, so anything else in the folder stays out too.

## Commands

```sh
./aim backup                                     # everything, to your downloads
./aim backup --path /mnt/usb                     # to a folder, or a file name ending in .breezybackup
./aim backup --include scenarios,groups,settings
./aim restore FILE --check                       # only say what would change
./aim restore FILE
./aim restore FILE --include runs
./aim restore FILE --include all --replace       # your display settings too, and the backup's version wins
./aim data-folder                                # where your data is
./aim data-folder --folder /mnt/drive/BreezyAim
./aim data-folder --usual
```

They answer in JSON. MCP has the same as `back_up`, `restore_backup` and `data_folder`. `backup` fits in a daily cron job or scheduled task. Old backups are yours to delete.

## Where your data is

| System | Usual folder |
|---|---|
| Linux, macOS | `~/.local/share/breezyaim`, or `$XDG_DATA_HOME/breezyaim` if that is set |
| Windows | `%LOCALAPPDATA%\breezyaim` |

If you only have the older `agenticaimtrainer` folder on Linux or macOS, the game keeps using it. **Your data** shows the one in use, and **Open** opens it.

To keep it somewhere else, drop a folder on that page or use `./aim data-folder --folder`.

- An empty folder gets a copy of everything, and every file is read back to check it. A folder with other things in it gets a `BreezyAim` folder inside.
- Your old folder stays as it was. Delete it yourself once you're happy, but keep `online`, `update`, `usage.json` and `data-folder.json` if it is the usual one.
- If the folder has a library already, the game switches to that one and leaves both as they are. To put them together, back up first, switch, then restore.
- Logins, updates and usage counts always stay in the usual folder.

If the folder is on a drive that isn't connected, the game says so and doesn't start over with an empty library.

`AIM_HOME` comes before all this. It sets the whole folder, logins included, which suits a portable or test library. Any program that starts the game has to set it.

## Syncing it yourself

Sync a folder that you chose as your data folder, not the usual one. Your logins then can't end up in it.

1. On the first computer, move your data into the synced folder as above. Wait until it has synced.
2. On the next computer, back up first if you have played there. Then choose the same folder. The game finds the library and uses it.
3. If you made a backup there, restore it now.

**Play on one computer at a time**, and let it sync before you start on the next. Runs can't clash, since each is a file of its own that never changes. But settings, groups and tuning are files that change, so with two games open the last one to save wins. A game that is already open shows new runs once you start it again.

Display settings are in `settings.json` and `settings-profiles.json` with the rest, so synced computers share them. If yours need different ones, leave both files out of the sync.

Leave these out. The game makes them again or doesn't need them:

```text
runs/index.jsonl
restore-unfinished.json
.restore.lock
*.blood-tmp-*
bench
freezes.jsonl
```

- **Syncthing:** put those lines in `.stignore`. If two computers changed the same file, Syncthing keeps both, one with `sync-conflict` in its name. Keep the one you want under the original name and delete the other. In `scenarios`, an extra one shows up as a second scenario.
- **Dropbox, OneDrive, iCloud Drive, Nextcloud:** set the folder to always stay on this computer. Otherwise the game may have to wait for a file to download, or not find it.
- **A network drive:** it works if it is always connected before you play, but the game reads and saves runs there, so a slow one makes loading slower.
- **Git:** replays are packed already, so they don't get smaller.

If you only want to add up the runs of several computers, sync the `runs` folder without `runs/index.jsonl`, or restore each computer's backup on the others.

### Copies with restic, Borg, rsync or File History

Point them at the data folder. Every file is saved whole, so a copy made while you play is fine. In the usual folder, leave out `online`, which has your login, `update` and `usage.json`. To get everything back, close the game and copy the files into the data folder, or restore the snapshot elsewhere and run `AIM_HOME=/path/to/snapshot ./aim backup --path ~` to make a backup that you can restore as above.

rsync can also bring runs from another computer without touching yours:

```sh
rsync -a --ignore-existing --exclude index.jsonl laptop:.local/share/breezyaim/runs/ ~/.local/share/breezyaim/runs/
```

## The file

This part is for people who write tools. `src/backup.blood` makes a backup, `src/restore.blood` reads it and `src/archive.blood` has the ZIP format.

A `.breezybackup` file is a ZIP. Its files have the same paths as in the data folder, except `computer/settings.json`, which has the half of `settings.json` that belongs to the computer. `settings-profiles.json` is only there if the player has more than the first profile. It has the name of each and the same half of its settings, and `active` names the one that `settings.json` belongs to. Replays are stored without compression. `breezyaim-backup.json` lists the rest:

```json
{
  "breezyaim": "backup", "version": 1, "game": "0.2.1", "system": "linux", "made": "2026-12-29T06:23:29Z",
  "parts": ["runs", "settings"],
  "files": [{"path": "settings.json", "size": 812, "sha256": "..."}]
}
```

- `version` only goes up if older games could no longer read the rest. The game refuses a higher one.
- A path that the game doesn't know is skipped and counted, so a later version can add files.
- `system` is `linux`, `windows`, `macos` or `browser`. The browser version only offers the `computer` part of a backup from a browser.
- A backup can be any size, since only its list and one file at a time are in memory. More than 65,535 files or 4 GB uses ZIP64, which current ZIP programs read. The limit is a million files, or about 16,000 hours of one-minute runs. With more than that, copy the folder.

Backups can come from strangers, so nothing in one is trusted:

- Names decide where a file goes, and only names on a fixed list are allowed. No path in a backup is ever joined to yours unchecked.
- Every file needs the right size and hash, then has to make sense as what it claims to be. Every replay is unpacked and checked against its scenario. What fails is skipped and named in the answer.
- Sizes are limited before anything is unpacked.
- Settings are applied one by one within their usual limits. A picture on another computer's network address is never looked up, because Windows could send your login there.
- Restored runs are held back from the leaderboards.

Files are written whole and flushed to the drive. `restore-unfinished.json` is there from before the first change until the last one is done.

## Room for sync later

The game has no sync service of its own. The layout leaves room for one, hosted by you or by us:

- A run's name is its ID and its content never changes. Two libraries merge by copying what the other lacks.
- The list of hashes in a backup is also what a sync client would compare to find what changed.
- Settings that follow the player are separate from ones that belong to a computer, and logins are outside both.
- Restoring already has the rules for when two computers disagree, and doing it again is safe.

Deletions aren't recorded, so restoring brings back a run that you deleted. A sync service would need to add that.
