"""Measure input lag on a set of virtual monitors: how long a mouse movement takes to reach the screen.

    python3 tools/lag.py ./aim                              every mode at 240 Hz
    python3 tools/lag.py OLD NEW --rounds 4                 compare builds, taking turns
    python3 tools/lag.py ./aim --hz 60,144,240,360          a set of monitors
    python3 tools/lag.py ./aim --modes enhanced --paths direct,copied
    python3 tools/lag.py ./aim --after tearing              each mode, changed to from tearing during play

Each build plays the same replay in full screen on a private desktop whose screen exists only in memory, so nothing appears on
your own and it gives the same answers with the monitor off. See tools/monitor/monitor.py for how, and what it needs.

Modes are uncapped, enhanced (Enhanced VSync), tearing, or a number for an FPS limit. With --paths, frames go to the screen
`direct`, or are `copied` by the desktop, as happens while a notification is showing.

Lag runs from each mouse movement until the frame that first shows it is on the screen. It leaves out the mouse and the monitor's
own delay. Repeated counts refreshes that showed the last frame again. A play that got no new frame to the screen at all says so,
as the picture can stand still after a change of mode. One play can settle differently from the next, above
all with Enhanced VSync, so compare builds over several rounds and look at the range as well as the average.

A real screen can still differ. Check there before calling a change to lag done.
"""
import argparse
import json
import math
from pathlib import Path
import shutil
import signal
import statistics
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / "monitor"))
from monitor import ROOT, Monitor, add_options

RUN = "20261227T170157814254Z-d446aa"
MODES = {
    "uncapped": ["enhanced_vsync=off", "allow_tearing=off", "fps_limit=0"],
    "enhanced": ["enhanced_vsync=on", "allow_tearing=off"],
    "tearing": ["enhanced_vsync=off", "allow_tearing=on", "fps_limit=0"],
}


def settings(mode):
    return ["display_mode=fullscreen", *(MODES[mode] if mode in MODES else ["enhanced_vsync=off", "allow_tearing=off", f"fps_limit={mode}"])]


def play(monitor, build, mode, args):
    words = settings(mode) if args.after is None else [*settings(args.after), "then", *settings(mode)]
    # Enhanced VSync leaves the GPU so little to do that its clock falls after a few seconds, and frames then take far longer
    # to draw. Wait for that, like `aim bench --suite modes`. The others keep it busy.
    cool = mode == "enhanced"
    begin = int(args.start * 1000)
    # COOL_MS, WARM_MS and BEFORE_MS in src/bench.blood.
    end = begin + (7000 if cool else 1200) + (0 if args.after is None else 700) + int(args.seconds * 1000)
    game = monitor.start([f"/work/{build}", "bench-window", "timed", RUN, begin, end, *(["cool"] if cool else []), *words], stdout=subprocess.PIPE, text=True)
    try:
        line = game.stdout.readline()
    finally:
        game.send_signal(signal.SIGTERM)
        try:
            game.wait(5)
        except subprocess.TimeoutExpired:
            game.kill()
            game.wait()
    if not line:
        sys.exit(f"Build {build + 1} stopped without a report")
    shot = json.loads(line)
    if not shot["screen"]:
        print(f"  {mode}{f' {build + 1}' if len(args.builds) > 1 else ''}: the picture stood still", flush=True)

    def at(values, share):
        values = sorted(values)
        return values[min(len(values) - 1, math.ceil(len(values) * share) - 1)] / 1e6 if values else None

    return {"fps": len(shot["frames"]) * 1e9 / sum(shot["frames"]), "frame_p99_ms": at(shot["frames"], .99),
            "lag_p50_ms": at(shot["screen"], .5), "lag_p99_ms": at(shot["screen"], .99), "lag_p999_ms": at(shot["screen"], .999),
            "repeated": None if mode == "tearing" else shot["repeated"], "refreshes": shot["refreshes"]}


def row(name, plays):
    def mean(key):
        values = [p[key] for p in plays if p[key] is not None]
        return statistics.fmean(values) if values else math.nan

    spread = [p["lag_p50_ms"] for p in plays if p["lag_p50_ms"] is not None]
    between = f"{min(spread):.2f} to {max(spread):.2f}" if len(spread) > 1 else ""
    repeated = "" if plays[0]["repeated"] is None else f"{sum(p['repeated'] for p in plays)} of {sum(p['refreshes'] for p in plays)}"
    print(f"  {name:20}{mean('fps'):8.0f}{mean('frame_p99_ms'):11.3f}{mean('lag_p50_ms'):10.2f}{mean('lag_p99_ms'):9.2f}{mean('lag_p999_ms'):9.2f}   {between:14}{repeated}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("builds", nargs="+", help="built binaries")
    parser.add_argument("--hz", default="240", help="refresh rates, with commas (default 240)")
    parser.add_argument("--modes", default="uncapped,enhanced,tearing", help="with commas (default uncapped,enhanced,tearing)")
    parser.add_argument("--paths", default="direct", help="direct, copied or both, with commas (default direct)")
    parser.add_argument("--after", help="a mode to begin each play in, changing to the one measured during play")
    parser.add_argument("--rounds", type=int, default=2, help="how many times to play each (default 2)")
    parser.add_argument("--seconds", type=float, default=3, help="how much of each play to measure (default 3)")
    parser.add_argument("--start", type=float, default=12, help="where in the replay to begin, in seconds (default 12)")
    add_options(parser)
    parser.add_argument("--json", action="store_true", help="print every play as JSON instead of the averages")
    args = parser.parse_args()
    modes, paths, rates = args.modes.split(","), args.paths.split(","), [float(h) for h in args.hz.split(",")]
    for m in modes + ([] if args.after is None else [args.after]):
        if m not in MODES and not (m.isdigit() and 30 <= int(m) <= 10000):
            parser.error(f"{m} is neither a mode ({', '.join(MODES)}) nor an FPS limit")
    if set(paths) - {"direct", "copied"}:
        parser.error("paths are direct and copied")
    builds = [Path(b).resolve(strict=True) for b in args.builds]

    everything = []
    for hz in rates:
        for path in paths:
            with Monitor(hz, args.size, args.scale, path == "copied", args.latch_us, args.card) as monitor:
                shutil.copytree(ROOT / "tests/runs", monitor.work / "home/runs")
                for i, b in enumerate(builds):
                    shutil.copy(b, monitor.work / str(i))
                if not args.json:
                    print(f"\n{args.size} at {hz:g} Hz, frames {'copied by the desktop' if path == 'copied' else 'straight to the screen'}")
                    print(f"  {'':20}{'FPS':>8}{'frame p99':>11}{'lag p50':>10}{'p99':>9}{'p99.9':>9}   {'p50 range':14}repeated")
                for mode in modes:
                    plays = [[] for _ in builds]
                    for n in range(args.rounds):
                        for i in (range(len(builds)) if n % 2 == 0 else reversed(range(len(builds)))):
                            plays[i].append(play(monitor, i, mode, args))
                    for i, p in enumerate(plays):
                        everything += [{"hz": hz, "path": path, "mode": mode, "build": args.builds[i], **one} for one in p]
                        if not args.json:
                            row((f"{mode} FPS limit" if mode.isdigit() else mode) + (f" {i + 1}" if len(builds) > 1 else ""), p)
    if args.json:
        print(json.dumps(everything))


if __name__ == "__main__":
    main()
