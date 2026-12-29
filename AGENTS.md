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

Blood changes quickly. Before starting sizeable work, run `blood update --check`. If a newer release is available, use `blood update`, then update the pin in `package.blood`, the lockfile, the Blood skill and Blood's part of `THIRD-PARTY-NOTICES.md`. Verify the upgrade and commit it separately.

An upgrade can change rounding and stop saved and leaderboard replays from matching. If `src/golden_tests.blood` fails, don't update its numbers. Keep the old behaviour in our own code, as `simulation_angle` does, or hold the upgrade and tell Matt.

## Mac support

Keep the Mac version working where that's cheap, but Linux and Windows come first. Don't hold up a change or a release for a problem that only the Mac has. Tell Matt about it instead.

When a change touches Mac code, test it on Matt's MacBook over SSH if it's awake, instead of a Nightly run with `mac=true`. Work in a folder of your own there, and leave the installed game and its data alone.
