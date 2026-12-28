"""Run a program on a virtual monitor: a private desktop whose screen exists only in memory.

    python3 tools/monitor/monitor.py --hz 144 ./aim bench-window ready

It starts a second Hyprland in a sandbox and gives it a screen with any refresh rate, which takes and shows frames when a real
one would. The program draws on the real GPU, but nothing reaches your desktop, monitor or mouse, so you can keep working. The
program sees this repository read-only, an empty AIM_HOME and no sound.

--copied has the desktop copy every frame, as it does while a notification is showing. Otherwise full screen frames go straight
to the screen. tools/lag.py uses this to measure input lag.

It needs Linux with Hyprland, its aquamarine library, g++, pkg-config and bubblewrap (bwrap). screen.cpp replaces parts of
aquamarine, so a new Hyprland can break it. Made for 0.57.
"""
import argparse
import hashlib
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
UID = os.getuid()
CONFIG = """
hl.monitor({{ output = "SCREEN", mode = "{size}@{hz}", position = "0x0", scale = {scale} }})
hl.config({{
  general = {{ allow_tearing = true }},
  misc = {{ vrr = 0, disable_hyprland_logo = true, disable_splash_rendering = true }},
  render = {{ direct_scanout = {direct} }},
  animations = {{ enabled = false }},
  xwayland = {{ enabled = false }},
  ecosystem = {{ no_update_news = true, no_donation_nag = true }},
  cursor = {{ invisible = true }},
}})
"""
# Runs inside the compositor's sandbox. If that can see a monitor or a seat, something is wrong with it.
HOST = r"""
for bad in /dev/dri/card* /dev/nvidia-modeset /run/seatd.sock /run/systemd /run/dbus; do
    [ ! -e $bad ] || { echo "$bad is visible, refusing to start"; exit 1; }
done
export HYPRLAND_NO_CRASHREPORTER=1 HYPRLAND_NO_SD_VARS=1 HYPRLAND_NO_SD_NOTIFY=1
LD_PRELOAD=/work/screen.so Hyprland --config /work/hyprland.lua & h=$!
for i in $(seq 100); do
    s=$(ls $XDG_RUNTIME_DIR/hypr 2> /dev/null | head -1)
    [ -n "$s" ] && [ -S $XDG_RUNTIME_DIR/hypr/$s/.socket.sock ] && break
    sleep .1
done
export HYPRLAND_INSTANCE_SIGNATURE=$s; sleep .5
hyprctl output create headless SCREEN; sleep .5; hyprctl dismissnotify
touch /work/ready; wait $h
"""


def screen_library():
    """Build screen.cpp once for each version of it and of aquamarine."""
    flags = subprocess.run(["pkg-config", "--cflags", "--libs", "aquamarine", "hyprutils", "libdrm", "pixman-1", "egl"], capture_output=True, text=True)
    if flags.returncode:
        sys.exit(f"The virtual monitor needs the headers of Hyprland's libraries:\n{flags.stderr}")
    version = subprocess.run(["pkg-config", "--modversion", "aquamarine", "hyprutils"], capture_output=True, text=True).stdout
    name = hashlib.sha256((HERE / "screen.cpp").read_bytes() + version.encode()).hexdigest()[:16]
    out = ROOT / "build/monitor" / f"screen-{name}.so"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        part = out.with_suffix(f".{os.getpid()}")
        subprocess.run(["g++", "-std=c++26", "-O2", "-shared", "-fPIC", "-o", part, HERE / "screen.cpp", *shlex.split(flags.stdout)], check=True)
        part.rename(out)
    return out


class Monitor:
    """A virtual monitor for as long as the `with` block runs. `work` is the folder that programs on it see as /work."""

    def __init__(self, hz=240, size="1920x1080", scale=1, copied=False, latch_us=0, card=None):
        for tool in ("Hyprland", "hyprctl", "bwrap", "g++", "pkg-config"):
            if not shutil.which(tool):
                sys.exit(f"The virtual monitor needs {tool}")
        cards = sorted(Path("/dev/dri").glob("renderD*"))
        if not card and not cards:
            sys.exit("The virtual monitor needs a GPU")
        self.card = str(card or cards[0])
        self.config = CONFIG.format(size=size, hz=hz, scale=scale, direct=0 if copied else 2)
        self.latch_us = latch_us

    def sandbox(self, words, env, windows):
        """The command that runs `words` with the GPU, but no monitor, seat, session bus, network or real desktop."""
        devices = [self.card, *(str(p) for p in Path("/dev").glob("nvidia*") if p.is_char_device())]
        if not windows:
            # NVIDIA's driver reads this for any window. A compositor could reach the real monitor with it.
            devices = [d for d in devices if d != "/dev/nvidia-modeset"]
        box = ["bwrap", "--unshare-pid", "--unshare-ipc", "--unshare-net", "--unshare-uts", "--die-with-parent", "--new-session", "--clearenv",
               "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib", "/lib64", "--symlink", "usr/bin", "/bin",
               "--ro-bind", "/etc", "/etc", "--proc", "/proc", "--dev", "/dev", "--ro-bind", "/sys", "/sys", "--tmpfs", "/tmp", "--tmpfs", "/run"]
        for d in devices:
            box += ["--dev-bind", d, d]
        box += ["--bind", str(self.work / "run"), f"/run/user/{UID}", "--bind", str(self.work), "/work", "--ro-bind", str(ROOT), "/repo", "--chdir", "/repo"]
        env = {"PATH": "/usr/bin", "HOME": "/tmp", "LANG": "C.UTF-8", "XDG_RUNTIME_DIR": f"/run/user/{UID}", "AIM_CARD": self.card, "AIM_LATCH_US": str(self.latch_us), **env}
        for k, v in env.items():
            box += ["--setenv", k, v]
        return [*box, *words]

    def start(self, words, env={}, **options):
        """Start a program on the monitor."""
        env = {"WAYLAND_DISPLAY": self.display, "AIM_HOME": "/work/home", "AIM_SOUND": "null", **env}
        return subprocess.Popen(self.sandbox([str(w) for w in words], env, True), **options)

    def __enter__(self):
        library = screen_library()
        self.work = Path(tempfile.mkdtemp(prefix="aim-monitor-"))
        self.host = None
        try:
            (self.work / "run").mkdir(mode=0o700)
            (self.work / "home").mkdir()
            shutil.copy(library, self.work / "screen.so")
            (self.work / "hyprland.lua").write_text(self.config)
            with open(self.work / "hyprland.log", "w") as log:
                self.host = subprocess.Popen(self.sandbox(["bash", "-c", HOST], {}, False), stdout=log, stderr=log)
            until = time.monotonic() + 15
            while not (self.work / "ready").exists():
                if self.host.poll() is not None or time.monotonic() > until:
                    log = (self.work / "hyprland.log").read_text(errors="replace")
                    sys.exit("The virtual monitor did not start. The end of its log:\n" + "\n".join(log.splitlines()[-15:]))
                time.sleep(0.05)
            self.display = next(p.name for p in sorted((self.work / "run").glob("wayland-*")) if p.suffix != ".lock")
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        if self.host:
            self.host.terminate()
            try:
                self.host.wait(5)
            except subprocess.TimeoutExpired:
                self.host.kill()
                self.host.wait()
        shutil.rmtree(self.work, ignore_errors=True)


def add_options(parser):
    parser.add_argument("--size", default="1920x1080", help="in pixels (default 1920x1080)")
    parser.add_argument("--scale", type=float, default=1, help="the desktop's scale (default 1)")
    parser.add_argument("--latch-us", type=int, default=0, help="how long before a refresh the screen stops taking frames for it (default 0)")
    parser.add_argument("--card", help="the GPU's render node (default the first in /dev/dri)")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--hz", type=float, default=240, help="refresh rate (default 240)")
    parser.add_argument("--copied", action="store_true", help="have the desktop copy every frame")
    add_options(parser)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if not args.command:
        parser.error("name a program to run")
    with Monitor(args.hz, args.size, args.scale, args.copied, args.latch_us, args.card) as monitor:
        game = monitor.start(args.command)
        try:
            code = game.wait()
        except KeyboardInterrupt:
            game.terminate()
            code = game.wait()
    sys.exit(code)


if __name__ == "__main__":
    main()
