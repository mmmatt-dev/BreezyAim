"""Compare two builds by playing the same replay through each in turn, in windows nobody sees.

    python3 tools/ab.py OLD NEW

OLD and NEW are built binaries. Pairs of plays swap order each time (old new, new old, ...), so the PC warming up or
another program coming and going falls on both alike. Each line gives the change from OLD to NEW with a 95% confidence
interval from the pairs. If the interval includes 0, this many plays cannot tell the difference. Comparing a build with
itself shows how much is noise. The default takes about a minute. More --pairs narrow the interval, and longer plays
steady the slowest frames.

On Windows it plays in a small window that never takes the focus. `--full` fills the monitor instead, which is what players get, and
needs the screen for as long as it runs. It keeps the game in front, because Windows shows one that another window covers
late, or not at all. `--timed` also follows every frame to the screen, if both builds can.

It plays a run from tests/runs in a temporary AIM_HOME, so it never touches the player's own.
"""
import argparse
import ctypes
import json
import math
import os
from pathlib import Path
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import threading
import time

WINDOWS = sys.platform == "win32"
TESTS = Path(__file__).resolve().parent.parent / "tests"
RUN = "20261227T170157814254Z-d446aa"
WARM_MS = 1200  # WARM_MS in src/bench.blood
# Two-sided 95% points of Student's t for 1, 2, 3... degrees of freedom.
T95 = [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09]


def keep_in_front(game):
    """Put the game's window above all others until it stops. Windows does not always give a program that we start the focus."""
    user = ctypes.windll.user32
    kind = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)

    def look(window, _):
        owner = ctypes.c_uint32()
        user.GetWindowThreadProcessId(ctypes.c_void_p(window), ctypes.byref(owner))
        if owner.value == game.pid and user.IsWindowVisible(ctypes.c_void_p(window)):
            user.SetWindowPos(ctypes.c_void_p(window), ctypes.c_void_p(-1), 0, 0, 0, 0, 3)
            if user.GetForegroundWindow() != window:
                user.SetForegroundWindow(ctypes.c_void_p(window))
        return 1

    while game.poll() is None:
        user.EnumWindows(kind(look), None)
        time.sleep(0.25)


def play(binary, home, args):
    """One play in a process of its own, like `aim bench`: what every frame and input took, in nanoseconds."""
    begin = int(args.start * 1000)
    words = [binary, "bench-window", "timed" if args.timed else "play", args.run, str(begin), str(begin + WARM_MS + int(args.seconds * 1000)), *args.set, *(["display_mode=fullscreen"] if args.full else [])]
    aside = {"AIM_ASIDE": "1"} if WINDOWS and not args.full else {}
    game = subprocess.Popen(words, stdout=subprocess.PIPE, text=True, env={**os.environ, "AIM_HOME": home, "AIM_SOUND": "null", **aside})
    if WINDOWS and args.full:
        threading.Thread(target=keep_in_front, args=[game], daemon=True).start()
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
        sys.exit(f"{binary} stopped without a report")
    return json.loads(line)


def measure(shot, missed):
    def at(values, share):
        values = sorted(values)
        return values[min(len(values) - 1, math.ceil(len(values) * share) - 1)] / 1e6

    # Older builds only say when they gave the desktop a frame, which was as soon as it was finished.
    frames, inputs = shot["frames"], shot.get("ready", shot["inputs"])
    out = {
        "FPS": len(frames) * 1e9 / sum(frames),
        "frame p50 ms": at(frames, .5), "frame p99 ms": at(frames, .99), "frame p99.9 ms": at(frames, .999),
        "input to frame p50 ms": at(inputs, .5), "input to frame p99 ms": at(inputs, .99),
    }
    if shot["screen"]:
        out |= {"mouse to screen p50 ms": at(shot["screen"], .5), "mouse to screen p99 ms": at(shot["screen"], .99)}
        missed["refreshes"] += shot["refreshes"]
        missed["repeated"] += shot["repeated"]
    return out


def ticks():
    """Busy and total CPU time of the whole PC, and how much of the first was ours or that of programs we waited for."""
    if WINDOWS:
        idle, kernel, user = (ctypes.c_uint64() for _ in range(3))
        ctypes.windll.kernel32.GetSystemTimes(*map(ctypes.byref, (idle, kernel, user)))
        # The kernel's time includes the idle time.
        return kernel.value + user.value - idle.value, kernel.value + user.value
    row = [int(n) for n in open("/proc/stat").readline().split()[1:9]]
    return sum(row) - row[3] - row[4], sum(row)


def compare(args):
    """Runs inside hidden.sh."""
    with tempfile.TemporaryDirectory(prefix="aim-ab-") as home:
        shutil.copytree(args.runs, Path(home) / "runs")
        # The first play after a rest is slower, so it does not count.
        size = None
        play(args.old, home, args)
        before, mine = ticks(), sum(os.times()[2:4])
        plays = {"old": [], "new": []}
        missed = {n: {"refreshes": 0, "repeated": 0} for n in plays}
        for i in range(args.pairs):
            for name in ("old", "new") if i % 2 == 0 else ("new", "old"):
                shot = play(getattr(args, name), home, args)
                if size not in (None, (shot["width"], shot["height"])):
                    sys.exit("The window changed size between plays, so they cannot be compared")
                size = shot["width"], shot["height"]
                plays[name].append(measure(shot, missed[name]))
            print(f"pair {i + 1} of {args.pairs}: " + ", ".join(f"{n} {p[-1]['FPS']:.0f} FPS" for n, p in plays.items()), file=sys.stderr)
        after = ticks()
    # Windows doesn't count the time of programs we waited for, so there it is that of the whole PC.
    games = 0 if WINDOWS else (sum(os.times()[2:4]) - mine) * os.sysconf("SC_CLK_TCK")
    others = 100 * max(0, after[0] - before[0] - games) / (after[1] - before[1])

    rows = {}
    for key in plays["old"][0]:
        old, new = ([p[key] for p in plays[name]] for name in ("old", "new"))
        steps = [math.log(b / a) for a, b in zip(old, new)]
        middle = statistics.fmean(steps)
        spread = T95[min(len(steps) - 1, len(T95)) - 1] * statistics.stdev(steps) / math.sqrt(len(steps))
        low, change, high = (100 * math.expm1(v) for v in (middle - spread, middle, middle + spread))
        rows[key] = {"old": statistics.median(old), "new": statistics.median(new), "change_pct": change, "low_pct": low, "high_pct": high}
    if args.json:
        print(json.dumps({"width": size[0], "height": size[1], "pairs": args.pairs, "seconds": args.seconds, "other_cpu_pct": others, "missed": missed, "result": rows}))
        return
    print(f"{args.pairs} pairs of {args.seconds:g} s at {size[0]}x{size[1]}. {'The whole PC' if WINDOWS else 'Everything else on the PC'} used {others:.0f}% of the CPU.")
    print(f"{'':25}{'old':>10}{'new':>10}{'change':>10}   95% interval")
    for key, r in rows.items():
        digits = 0 if key == "FPS" else 4
        better = (r["change_pct"] > 0) == (key == "FPS")
        verdict = "no clear change" if r["low_pct"] <= 0 <= r["high_pct"] else "better" if better else "worse"
        print(f"{key:25}{r['old']:10.{digits}f}{r['new']:10.{digits}f}{r['change_pct']:+9.1f}%   {r['low_pct']:+.1f}% to {r['high_pct']:+.1f}%  {verdict}")
    if missed["new"]["refreshes"]:
        print("Refreshes that showed the last frame again: " + ", ".join(f"{n} {m['repeated']} of {m['refreshes']}" for n, m in missed.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("old")
    parser.add_argument("new")
    parser.add_argument("--pairs", type=int, default=8, help="how many times to play each (default 8)")
    parser.add_argument("--seconds", type=float, default=1.5, help="how much of each play to measure (default 1.5)")
    parser.add_argument("--start", type=float, default=20, help="where in the run to begin, in seconds (default 20)")
    parser.add_argument("--run", default=RUN, help="which run to play")
    parser.add_argument("--runs", type=Path, default=TESTS / "runs", help="the folder it is in (default tests/runs)")
    parser.add_argument("--set", action="append", default=[], metavar="SETTING=VALUE", help="play with this setting, for example enhanced_vsync=on")
    parser.add_argument("--full", action="store_true", help="fill the monitor. Windows only")
    parser.add_argument("--timed", action="store_true", help="also measure mouse to screen and repeated refreshes")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--hidden", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.pairs < 2:
        parser.error("two pairs at least, or there is no telling how noisy they are")
    args.old, args.new = (str(Path(b).resolve(strict=True)) for b in (args.old, args.new))
    if args.hidden or WINDOWS:
        return compare(args)
    limit = 30 + (2 * args.pairs + 1) * (args.seconds + WARM_MS / 1000 + 8)
    script = [sys.executable, __file__, *sys.argv[1:], "--hidden"]
    sys.exit(subprocess.run(["bash", TESTS / "hidden.sh", *script], env={**os.environ, "AIM_TIMEOUT": str(int(limit))}).returncode)


if __name__ == "__main__":
    main()
