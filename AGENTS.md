# BreezyAim

An aim trainer where your agents can analyse your runs and help you improve your aim.

## What makes BreezyAim special

- **Built for agents.** The CLI and MCP server expose every player action. A skill teaches agents how to coach.
- **Full replays.** Save every input at 1000 Hz so agents can analyse each one.
- **Adjustable scenarios.** Players can enter custom percentages, including decimals, for speed, target size, distance and acceleration in any scenario. Each variant keeps its own scores and overrides without changing the original.
- **Determinism.** Runs are deterministic, so players can reuse a seed to practise the same target movements.
- **Light when idle.** Leaving the trainer open or paused shouldn't slow down other games.

## Use Blood's own tools

Read the [Blood skill](.agents/skills/blood/SKILL.md) before writing Blood. Check `blood --help` and `blood guide list` first for built-in tools like the profiler, benchmarks and fuzzer.

## Keep Blood up to date

Upgrades have a thread of their own, so don't start one as part of other work. Carry on with the version in `package.blood`, even while an upgrade is under way elsewhere. If yours has already started, finish it, but check `main` and open PRs before filing so there aren't two.

To upgrade, run `blood update`, then update the pin in `package.blood`, the lockfile, the Blood skill and Blood's part of `THIRD-PARTY-NOTICES.md`. Verify the upgrade and commit it separately.

An upgrade can change rounding and stop saved and leaderboard replays from matching. If `src/golden_tests.blood` fails, don't update its numbers. Keep the old behaviour in our own code, as `simulation_angle` does, or hold the upgrade and tell Matt.

## When to use GitHub runs

Matt releases the game himself by starting the Release workflow. Never start a real release unless he asks. It runs every test before it sends anything to players, so most changes don't need a run of their own.

The Website workflow tests `server/` and puts it online as soon as a change to it reaches `main`. So a change there has to work with the game that players have now, not only with the one on `main`.

- **Most changes:** run the tests here and `python3 tools/windows.py`, which takes seconds and catches Windows link errors, then merge without a GitHub run.
- **Risky changes:** do one run before merging if you change Windows-only code (files, windows, sound or updates), packaging or the workflows. For Windows code, use the Windows workflow (`gh workflow run windows.yml --ref BRANCH`). For packaging or workflows, use a dry run of Release (`gh workflow run release.yml --ref BRANCH -f dry_run=true`). For the Website workflow, run it on your branch, which only tests.
- Get everything passing here first, so one run is enough.

## Waiting for GitHub runs

Our workflows only run when started by hand or once a change is on `main`, so their results never show up as PR checks. `watch_pull_request` can't see them, and a thread relying on it waits until Matt notices.

To wait for a run, such as a dry run of Release before a merge:

1. Get its ID from the URL `gh workflow run` prints, or from `gh run list`, and check that it's for the commit you pushed.
2. Run `gh run watch ID --interval 20 --exit-status` as a background command.
3. Call `t3_background_wait` with that command's task ID, then end your turn.

This isn't a PR wait, so T3 Code's rule against `gh --watch` doesn't apply. Don't use `watch_pull_request` just to wait for one of these runs. If you watch a PR for reviews or conflicts, unwatch it before handing back.

## Mac support

Keep the Mac version working where that's cheap, but Linux and Windows come first. Don't hold up a change or a release for a problem that only the Mac has. Tell Matt about it instead.

When a change touches Mac code, test it on Matt's MacBook over SSH if it's awake, instead of a Release dry run with `mac=true`. Work in a folder of your own there, and leave the installed game and its data alone.
