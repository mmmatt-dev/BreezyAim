"""Imitate other PCs on Windows, and see what a build costs and what it survives. Needs the screen while it runs.

    python tools/pc.py like --hz 60 --cores 2 -- COMMAND    # run a command at another refresh rate, on fewer CPU threads
    python tools/pc.py like --busy EXE --busy-fps 60 -- COMMAND    # or while a second game keeps the GPU busy
    python tools/pc.py cost EXE --set enhanced_vsync=on     # CPU of each thread, and power and use of an NVIDIA card
    python tools/pc.py upset EXE                            # resize, minimize, cover and maximize it during a play
    python tools/pc.py session EXE                          # play from the menus with a fast mouse, pausing again and again

COMMAND is often `python tools/ab.py OLD NEW --full --timed`. EXE is a built game, such as build/windows/BreezyAim.exe.
The refresh rate has to be one that the monitor offers. It goes back afterwards, and Windows never saves the change.

It plays a run from tests/runs in a temporary AIM_HOME, so it never touches the player's own.
"""
import argparse
import contextlib
import ctypes
import ctypes.wintypes as wt
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time

import ab

user, kernel = (ctypes.WinDLL(n, use_last_error=True) for n in ("user32", "kernel32")) if ab.WINDOWS else (None, None)
MODE_SIZE, MODE_HZ = 68, 184  # Where DEVMODEW keeps its own size and the refresh rate.


@contextlib.contextmanager
def game(exe, home, kind, begin, end, sets, **env):
    """A game playing from `begin` to `end` ms of the run. It is stopped afterwards."""
    if not (Path(home) / "runs").exists():
        shutil.copytree(ab.TESTS / "runs", Path(home) / "runs")
    words = [str(Path(exe).resolve(strict=True)), "bench-window", kind, ab.RUN, str(begin), str(end), *sets]
    it = subprocess.Popen(words, stdout=subprocess.PIPE, text=True, env={**os.environ, "AIM_HOME": str(home), "AIM_SOUND": "null", **env})
    try:
        yield it
    finally:
        it.kill()
        it.wait()


def screen_mode():
    mode = ctypes.create_string_buffer(220)
    ctypes.c_uint16.from_buffer(mode, MODE_SIZE).value = 220
    user.EnumDisplaySettingsW(None, -1, mode)
    return mode, ctypes.c_uint32.from_buffer(mode, MODE_HZ)


@contextlib.contextmanager
def refresh_rate(hz):
    mode, now = screen_mode()
    if hz in (None, now.value):
        yield
        return
    now.value = hz
    if user.ChangeDisplaySettingsExW(None, mode, None, 4, None):  # CDS_FULLSCREEN: only for now.
        sys.exit(f"The monitor doesn't offer {hz} Hz")
    try:
        yield
    finally:
        user.ChangeDisplaySettingsExW(None, None, None, 0, None)
        print(f"Back at {screen_mode()[1].value} Hz")


def like(args, home):
    with refresh_rate(args.hz):
        if args.cores:
            # Programs that we start get this too.
            kernel.SetProcessAffinityMask(wt.HANDLE(kernel.GetCurrentProcess()), ctypes.c_size_t((1 << args.cores) - 1))
        behind = game(args.busy, home, "play", 1000, 59000, ["enhanced_vsync=off", f"fps_limit={args.busy_fps}"], AIM_ASIDE="1") if args.busy else contextlib.nullcontext()
        with behind as other:
            if other:
                time.sleep(2)
            done = subprocess.run(args.command).returncode
            if other and other.poll() is not None:
                print("The other game stopped before the command did, so part of it ran alone")
    return done


class Thread(ctypes.Structure):
    _fields_ = [("size", wt.DWORD), ("usage", wt.DWORD), ("id", wt.DWORD), ("process", wt.DWORD), ("base", wt.LONG), ("delta", wt.LONG), ("flags", wt.DWORD)]


def thread_times(process):
    """CPU time of each thread in seconds. Windows counts this in cycles too, but how long one takes differs between PCs."""
    kernel.CreateToolhelp32Snapshot.restype = kernel.OpenThread.restype = wt.HANDLE
    every, entry, out = wt.HANDLE(kernel.CreateToolhelp32Snapshot(4, 0)), Thread(size=ctypes.sizeof(Thread)), {}
    more = kernel.Thread32First(every, ctypes.byref(entry))
    while more:
        if entry.process == process:
            handle, times = wt.HANDLE(kernel.OpenThread(0x40, 0, entry.id)), [ctypes.c_uint64() for _ in range(4)]
            if kernel.GetThreadTimes(handle, *map(ctypes.byref, times)):
                out[entry.id] = (times[2].value + times[3].value) / 1e7
            kernel.CloseHandle(handle)
        more = kernel.Thread32Next(every, ctypes.byref(entry))
    kernel.CloseHandle(every)
    return out


def cost(args, home):
    with game(args.exe, home, "play", 5000, 55000, [*args.set, "display_mode=fullscreen"]) as it:
        threading.Thread(target=ab.keep_in_front, args=[it], daemon=True).start()
        time.sleep(4)
        before, begin, cards = thread_times(it.pid), time.perf_counter(), []
        while time.perf_counter() - begin < args.seconds:
            time.sleep(1)
            if shutil.which("nvidia-smi"):
                said = subprocess.run(["nvidia-smi", "--query-gpu=power.draw,utilization.gpu", "--format=csv,noheader,nounits"], capture_output=True, text=True).stdout
                cards.append([float(n) for n in said.splitlines()[0].split(",")])
        after, took = thread_times(it.pid), time.perf_counter() - begin
        if it.poll() is not None:
            sys.exit("The game stopped")
    each = sorted((100 * (t - before.get(i, 0)) / took for i, t in after.items()), reverse=True)
    print(f"CPU: {sum(each):.1f}% of one core. Busiest threads: " + ", ".join(f"{t:.1f}%" for t in each[:4]))
    if cards:
        watts, use = (sum(c[i] for c in cards) / len(cards) for i in (0, 1))
        print(f"GPU: {watts:.0f} W, {use:.0f}% busy, with everything else on the PC")


def upset(args, home):
    with game(args.exe, home, "timed", 5000, 24000, args.set) as it:
        late = threading.Timer(60, it.kill)
        late.start()
        kind, found = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p), []

        def look(window, _):
            owner = ctypes.c_uint32()
            user.GetWindowThreadProcessId(ctypes.c_void_p(window), ctypes.byref(owner))
            if owner.value == it.pid and user.IsWindowVisible(ctypes.c_void_p(window)):
                found.append(ctypes.c_void_p(window))
            return 1

        while not found and it.poll() is None:
            user.EnumWindows(kind(look), None)
            time.sleep(0.05)

        def show(how, wait):
            user.ShowWindow(found[0], how)
            time.sleep(wait)

        def order(after, wait):
            user.SetWindowPos(found[0], ctypes.c_void_p(after), 0, 0, 0, 0, 0x13)
            time.sleep(wait)

        def bother():
            order(-1, 3)
            for size in (900, 600), (1500, 900), (700, 500), (1280, 760):
                user.SetWindowPos(found[0], None, 0, 0, *size, 0x16)
                time.sleep(0.5)
            show(6, 1.5)  # Minimize
            show(9, 2)  # Restore
            order(-2, 0)
            order(1, 2)  # Behind the others
            order(-1, 2)
            show(3, 1.5)  # Maximize
            show(9, 0)

        if found:
            threading.Thread(target=bother, daemon=True).start()
        line = it.stdout.readline()
        late.cancel()
    if not line:
        sys.exit("The game stopped without a report")
    shot, at, stops = json.loads(line), 0, []
    for took in shot["frames"]:
        at += took
        if took > 30e6:
            stops.append(f"{took / 1e6:.0f} ms at {at / 1e9:.1f} s")
    last = sorted(shot["screen"][-(len(shot["screen"]) // 10):])
    print(f"It finished the play with {len(shot['frames'])} frames, at {shot['width']}x{shot['height']}.")
    print(f"Mouse to screen in the last tenth: {last[len(last) // 2] / 1e6:.2f} ms" if last else "This PC can't time frames to the screen in this mode.")
    print("Stops over 30 ms, also those for minimizing and resizing: " + (", ".join(stops) or "none"))


class MouseInput(ctypes.Structure):
    _fields_ = [("x", wt.LONG), ("y", wt.LONG), ("data", wt.DWORD), ("flags", wt.DWORD), ("time", wt.DWORD), ("extra", ctypes.c_size_t)]


class KeyInput(ctypes.Structure):
    _fields_ = [("key", wt.WORD), ("scan", wt.WORD), ("flags", wt.DWORD), ("time", wt.DWORD), ("extra", ctypes.c_size_t)]


class Either(ctypes.Union):
    _fields_ = [("mouse", MouseInput), ("key", KeyInput)]


class Input(ctypes.Structure):
    _fields_ = [("kind", wt.DWORD), ("of", Either)]


ENTER, ESCAPE, SPACE = 0x0D, 0x1B, 0x20


def session(args, home):
    """Benchmarks go straight into play, so they miss what goes wrong on the way there and with a real mouse."""
    exe = str(Path(args.exe).resolve(strict=True))
    env = {**os.environ, "AIM_HOME": str(home), "AIM_SOUND": "null", "AIM_SERVER": "http://127.0.0.1:9"}
    subprocess.run([exe, "settings", "--usage-stats", "off", "--display-mode", "fullscreen"], env=env, check=True, stdout=subprocess.DEVNULL)
    for word in args.set or ["enhanced_vsync=off"]:
        key, value = word.split("=")
        subprocess.run([exe, "settings", f"--{key.replace('_', '-')}", value], env=env, check=True, stdout=subprocess.DEVNULL)
    it = subprocess.Popen([exe], env=env)
    done, moved, pauses, window, menus = threading.Event(), 0, 0, 0, ""

    def ours():
        owner = ctypes.c_uint32()
        user.GetWindowThreadProcessId(ctypes.c_void_p(user.GetForegroundWindow()), ctypes.byref(owner))
        return owner.value == it.pid

    def move():
        nonlocal moved
        begin = time.perf_counter()
        while not done.is_set():
            # Only while the game has the focus, or it would move the player's pointer.
            if time.perf_counter() >= begin + moved / args.rate and ours():
                user.SendInput(1, ctypes.byref(Input(0, Either(mouse=MouseInput(x=1 if moved // 200 % 2 else -1, flags=1)))), ctypes.sizeof(Input))
                moved += 1

    def title():
        text = ctypes.create_unicode_buffer(100)
        user.GetWindowTextW(ctypes.c_void_p(window), text, 100)
        return text.value

    def press(key):
        for flags in 0, 2:
            if ours():
                user.SendInput(1, ctypes.byref(Input(1, Either(key=KeyInput(key=key, scan=user.MapVirtualKeyW(key, 0), flags=flags)))), ctypes.sizeof(Input))
            time.sleep(0.03)

    def go(key, playing):
        """Press a key that leads into a scenario, or back to the menus. The title says when it has, so no key comes too early."""
        press(key)
        late = time.perf_counter() + 3
        while (title() != menus) != playing:
            if it.poll() is not None or time.perf_counter() > late:
                what = "stopped" if it.poll() is not None else "froze" if not answers() else f"lost a key press, or another window took it ({'not ' * (not ours())}in front)"
                sys.exit(f"The game {what} at pause {pauses + 1} of {args.pauses}, after {moved} steps of the mouse")
            time.sleep(0.005)

    def answers():
        """Whether its window still takes messages."""
        out = ctypes.c_size_t()
        return bool(user.SendMessageTimeoutW(ctypes.c_void_p(window), 0, None, None, 0, 1000, ctypes.byref(out)))

    user.GetForegroundWindow.restype = ctypes.c_void_p
    try:
        threading.Thread(target=ab.keep_in_front, args=[it], daemon=True).start()
        time.sleep(2.5)
        if not ours():
            sys.exit("Another window kept the focus")
        window = user.GetForegroundWindow()
        menus = title()
        go(ENTER, True)
        threading.Thread(target=move, daemon=True).start()
        for pauses in range(args.pauses):
            time.sleep(0.1)
            press(SPACE)
            time.sleep(1)
            go(ESCAPE, False)
            time.sleep(0.1)
            go(ESCAPE, True)
    finally:
        done.set()
        it.kill()
        it.wait()
    print(f"It took {moved} steps of the mouse and {args.pauses} pauses")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    kinds = parser.add_subparsers(dest="kind", required=True)
    p = kinds.add_parser("like", help="run a command as on another PC")
    p.add_argument("--hz", type=int, help="refresh rate")
    p.add_argument("--cores", type=int, help="how many CPU threads the command gets")
    p.add_argument("--busy", metavar="EXE", help="play this game in a small window behind, for up to 50 seconds")
    p.add_argument("--busy-fps", type=int, default=0, help="its FPS limit (default none)")
    p.add_argument("command", nargs="+")
    for name, about in ("cost", "CPU and GPU use of a play"), ("upset", "disturb a game while it plays"), ("session", "play from the menus, with pauses"):
        p = kinds.add_parser(name, help=about)
        p.add_argument("exe")
        p.add_argument("--set", action="append", default=[], metavar="SETTING=VALUE")
        if name == "cost":
            p.add_argument("--seconds", type=float, default=8)
        if name == "session":
            p.add_argument("--rate", type=int, default=1000, help="how often the mouse moves a second (default 1000)")
            p.add_argument("--pauses", type=int, default=12)
    args = parser.parse_args()
    if not ab.WINDOWS:
        parser.error("this only works on Windows")
    with tempfile.TemporaryDirectory(prefix="aim-pc-", ignore_cleanup_errors=True) as home:
        sys.exit({"like": like, "cost": cost, "upset": upset, "session": session}[args.kind](args, home))


if __name__ == "__main__":
    main()
