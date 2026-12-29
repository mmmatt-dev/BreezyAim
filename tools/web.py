"""Build the browser version into build/web and the replay viewer into build/replay, and serve them on this computer.

Pass --no-serve to only build them, --replay to build only the viewer, and --fallback to also make the game's copies for browsers without JSPI. Both folders are plain static sites that any host can serve.
Two headers make the browser's clock finer for the game, and `serve` sends them: Cross-Origin-Opener-Policy: same-origin and
Cross-Origin-Embedder-Policy: require-corp. The viewer needs neither. Here it is at /replay/ and opens files, but there are no leaderboards.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/"build/web"
VIEWER = ROOT/"build/replay"
SHADERS = {"scene": "scene.vert", "room": "room.vert", "paint": "scene.frag"}


def wasm_linker():
    """Look for LLD in the main checkout's .tools or on PATH."""
    git = ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]
    common = subprocess.run(git, cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    shared = sorted(Path(common).parent.glob(".tools/lld-*/bin/wasm-ld"))
    return str(shared[-1]) if shared else shutil.which("wasm-ld")


def link_env(linker):
    """Let Blood link a module that leaves some functions to whoever loads it. It only takes this flag for every system at once."""
    link = OUT.parent/"wasm-ld.sh"
    libraries = Path(linker).parent.parent/"lib"
    link.write_text(f'#!/bin/sh\nLD_LIBRARY_PATH="{libraries}:$LD_LIBRARY_PATH" exec "{linker}" "$@" --allow-undefined --strip-all\n')
    link.chmod(0o755)
    return dict(os.environ, BLOOD_WASM_LD=str(link))


def compile_wasm(entry, out):
    blood = shutil.which("blood") or sys.exit("Put Blood on PATH")
    linker = wasm_linker() or sys.exit("Install LLD, which has the wasm-ld that WebAssembly builds need")
    out.parent.mkdir(parents=True, exist_ok=True)
    # Never leave an old one behind when a build fails.
    out.unlink(missing_ok=True)
    env = link_env(linker)
    for args in ["pkg", "fetch"], ["build", entry, "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", str(out)]:
        if subprocess.run([blood, *args], cwd=ROOT, env=env).returncode:
            sys.exit(f"Could not build {out.name}")


def build():
    # Older copies would no longer match.
    for old in OUT.glob("*-fallback.wasm"):
        old.unlink()
    compile_wasm("aim.web.run", OUT/"aim.wasm")
    compile_wasm("aim.files.act", OUT/"files.wasm")
    for path in [*(ROOT/"web").iterdir(), *(ROOT/"assets/shaders").glob("*.vert"), *(ROOT/"assets/shaders").glob("*.frag"), ROOT/"assets/icon.png", *(ROOT/"assets/fonts").iterdir(), ROOT/"LICENSE", ROOT/"THIRD-PARTY-NOTICES.md"]:
        shutil.copy(path, OUT/path.name)


def build_fallback():
    """Copies of both modules for browsers without WebAssembly JSPI. `web/wait.js` runs them. This takes a minute or two."""
    tool = shutil.which("wasm-opt") or sys.exit("Install Binaryen, which has the wasm-opt that --fallback needs")
    host, files = ((ROOT/"web"/name).read_text() for name in ["host.js", "files.js"])
    names = [name for text, start in [(host, "const SUSPEND = "), (files, "export const WAITING = ")] for name in re.findall(r"'(\w+)'", text.split(start)[1].split("\n")[0])]
    waits = ",".join(f"env.aim_web_{name}" for name in names)
    # What Blood uses, and no more, so that nothing newer gets in.
    features = [f"--enable-{f}" for f in ["simd", "bulk-memory", "nontrapping-float-to-int", "sign-ext", "mutable-globals", "multivalue", "reference-types", "tail-call", "extended-const"]]
    does = [subprocess.Popen([tool, OUT/f"{name}.wasm", *features, "--asyncify", f"--pass-arg=asyncify-imports@{waits}", "-O1", "-o", OUT/f"{name}-fallback.wasm"]) for name in ["aim", "files"]]
    if any([p.wait() for p in does]):
        sys.exit("wasm-opt failed")


def build_viewer():
    compile_wasm("aim.embed.open", VIEWER/"replay.wasm")
    for path in [*(ROOT/"replay").iterdir(), ROOT/"web/painter.js", ROOT/"web/keys.js", ROOT/"web/pass.js", ROOT/"assets/icon.png", *(ROOT/"assets/fonts").iterdir(), ROOT/"LICENSE", ROOT/"THIRD-PARTY-NOTICES.md"]:
        shutil.copy(path, VIEWER/path.name)
    # One file instead of three to wait for.
    text = {name: (ROOT/"assets/shaders"/file).read_text() for name, file in SHADERS.items()}
    (VIEWER/"shaders.js").write_text("// The game's shaders, from assets/shaders.\n" + "".join(f"export const {name} = {json.dumps(source)}\n" for name, source in text.items()))


class Page(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        if path.split("?")[0].startswith("/replay/"):
            self.directory = str(VIEWER)
            path = path.removeprefix("/replay")
        else:
            self.directory = str(OUT)
            # The website has the game here.
            if path.startswith("/play/"):
                path = path.removeprefix("/play")
        return super().translate_path(path)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *_):
        pass


def serve():
    # Always the same port if it is free, because the browser keeps runs by address.
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 8017), partial(Page, directory=OUT))
    except OSError:
        sys.exit("Port 8017 is taken, probably by this page in another terminal: http://localhost:8017")
    print("BreezyAim is at http://localhost:8017, and the replay viewer at http://localhost:8017/replay/. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    build_viewer()
    if "--replay" not in sys.argv:
        build()
        if "--fallback" in sys.argv:
            build_fallback()
    if "--no-serve" not in sys.argv:
        serve()
