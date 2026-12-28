"""Build the browser version into build/web and serve it on this computer.

Pass --no-serve to only build it. The folder is a plain static site that any host can serve. Two headers make the browser's
clock finer, and `serve` sends them: Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/"build/web"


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


def build():
    blood = shutil.which("blood") or sys.exit("Put Blood on PATH")
    linker = wasm_linker() or sys.exit("Install LLD, which has the wasm-ld that WebAssembly builds need")
    OUT.mkdir(parents=True, exist_ok=True)
    # Never leave an old game behind when a build fails.
    (OUT/"aim.wasm").unlink(missing_ok=True)
    env = link_env(linker)
    for args in ["pkg", "fetch"], ["build", "aim.web_run", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", str(OUT/"aim.wasm")]:
        if subprocess.run([blood, *args], cwd=ROOT, env=env).returncode:
            sys.exit("Could not build the game")
    for path in [*(ROOT/"web").iterdir(), *(ROOT/"assets/shaders").glob("*.vert"), *(ROOT/"assets/shaders").glob("*.frag"), ROOT/"assets/icon.png", *(ROOT/"assets/fonts").iterdir(), ROOT/"LICENSE", ROOT/"THIRD-PARTY-NOTICES.md"]:
        shutil.copy(path, OUT/path.name)


class Page(SimpleHTTPRequestHandler):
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
    print("BreezyAim is at http://localhost:8017. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    build()
    if "--no-serve" not in sys.argv:
        serve()
