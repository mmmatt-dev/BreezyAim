# How replays are stored

A replay is the ID of a scenario, the seed, the player's aim and every input, so the game can work out the rest. A minute takes 9 to 10 KB. It is exact: unpacking gives back every input, and the run scores the same to the last digit.

## 1000 Hz

Replays keep mouse motion at 1000 Hz. A mouse at that rate or below is saved as it was. For a faster or uneven one, each report moves to the nearest millisecond, and motion at the same time adds up. The run is then scored again from what is saved, so its score always matches its replay. Clicks and keys keep their order.

## Scenarios

`runs/scenarios/<ID>.json` holds each scenario once, exactly as played: the movement, speed, size, shape, duration and simulation version. The ID is a hash of all that, the same one that decides which runs compete with each other. So a file can't change without the game noticing, and a replay whose scenario is missing says so. Changing or deleting a scenario in your list never touches these.

## The file

A `.breezy` replay begins with `BZY`, a version byte and the length of the scenario data as a little-endian 32-bit integer. The scenario data comes next, then the replay payload. Older binary `.aat` files and leaderboard submissions use the payload directly.

| Version | Scenario data | Use |
|---|---|---|
| 2 | Empty | Private run. Resolve the variant ID in `runs/scenarios`. |
| 2 | Zstd-compressed built-in ID and optional tuning as JSON | Shared replay. Rebuild the scenario using the built-in defaults or the supplied setup. |
| 1 | Zstd-compressed scene as JSON | Shared replay with an embedded scenario, including older exports. |

The variant ID in the payload must match the reconstructed scene exactly. Sharing falls back to embedding if an older definition or its tuning cannot be reproduced. Keep released built-in definitions available to the reader when changing the catalog. No network lookup is needed.

### Replay payload

`src/replay.blood` has the exact layout.

| Part | Bytes in a minute | |
|---|---:|---|
| Start | 59 | `AAT`, a version byte, the scenario's ID, seed, sensitivity, FOV, length, score |
| Notes | 160 | Results, settings and how the run was played, as JSON in zstd with a dictionary |
| Inputs | 9,100 | See below |
| Seal | 8 | The start of a SHA-256 hash of the rest, to catch damage |

These are averages of 25 full runs at 600 DPI, packed by a model that had not seen them. The same runs took 58 KB in the first format, 6.2 times as much.

A program that only checks scores can skip the notes: `read_head` gives everything else, and `unpack_inputs` the inputs.

## Inputs

Counts come from a smoothly moving hand, so they are almost evenly spaced. For each millisecond and axis, the game follows the hand and works out where it should be by now. That picks one of 735 rows in a table, which says how likely each count is. A range coder (rANS) then spends few bits on the expected and more on surprises. The rows start with what real runs taught them, from the 6 KB in `src/recording_model.blood`, and keep learning during the run.

Whatever isn't the motion of its millisecond at the usual time, such as clicks, keys and late reports, goes through a slower coder beside it. Motion that has no common step, such as fractions from a scaled pointer, is stored exactly with zstd instead and takes several times more space.

Unpacking a minute takes about 1.1 ms on one core as WebAssembly, and packing about 1.6 ms natively. A server can afford to unpack every replay it checks. An earlier version mixed 11 larger tables. Its inputs were 8% smaller, but took about 40 ms to unpack that way.

## Shared replays

Use **Share replay** to send a run to someone. It makes a copy with the same payload as a leaderboard submission, without the player's settings, computer and time played. A [scenario group](scenario-groups.md#the-file) also uses `.breezy` but contains plain JSON. A minute takes about 10 KB. `src/sharing.blood` has the exact layout.

These come from strangers, so opening one checks more than a saved replay needs:

- The file, the unpacked scenario and the number of inputs have upper limits.
- The scenario has to be within the limits for any scenario, and match the ID in the replay.
- Every input has to be a number that the game could have written, in order.
- The run is simulated again and must give the results in the file.
- The settings in it are thrown away unread, because some are paths to pictures.

The [replay viewer](development.md#the-replay-viewer) on the website makes the same checks with the same code. It is watched from memory and never saved with the player's runs. Give a new layout its own `SHARED_FORMAT`, and keep reading the old one, because players keep these files.

## Older replays

Files from before this still load. To shrink them too, run:

```sh
./aim compact
```

It replaces a file only after unpacking the new one and finding exactly the same inputs, settings and results. Unlike new runs, they are not moved to 1000 Hz. The times at which pictures were shown, which some have, are dropped. Runs it left alone are listed in `left` with the reason. Versions of the game from before this format cannot read the result.

## Changing it

Reading repeats every prediction, so any change to `src/recording.blood`, `src/squeeze/` or the models makes saved replays unreadable. A replay in `tests/runs` fails the tests when that happens. Give the new version its own `FORMAT` and leave a reader for the old one in place.

Predictions only use whole numbers, so that every computer gets the same ones.

To train a new model on folders of runs:

```sh
blood run --release training.main -- ~/.local/share/breezyaim/runs > model.txt
```
