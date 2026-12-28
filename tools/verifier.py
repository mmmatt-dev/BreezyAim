"""Build the check that a server runs on uploaded replays into build/verifier/verify.wasm.

Pass --bench to also time it with Node on the replays in tests/runs, or on the files and folders named after it.
"""
from pathlib import Path
import shutil
import subprocess
import sys

from web import ROOT, link_env, wasm_linker

OUT = ROOT/"build/verifier"


def build():
    blood = shutil.which("blood") or sys.exit("Put Blood on PATH")
    linker = wasm_linker() or sys.exit("Install LLD, which has the wasm-ld that WebAssembly builds need")
    # A module keeps everything that its package exports. Leaving out the browser game makes this one a fifth of the size.
    skip = shutil.ignore_patterns("web.blood", "*_tests.blood")
    for folder in "src", "assets":
        shutil.rmtree(OUT/folder, ignore_errors=True)
        shutil.copytree(ROOT/folder, OUT/folder, ignore=skip)
    for name in "package.blood", "package.lock":
        shutil.copy(ROOT/name, OUT/name)
    wasm = OUT/"verify.wasm"
    wasm.unlink(missing_ok=True)
    env = link_env(linker)
    for args in ["pkg", "fetch"], ["build", "aim.aim_verify", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", str(wasm)]:
        if subprocess.run([blood, *args], cwd=OUT, env=env).returncode:
            sys.exit("Could not build the verifier")
    return wasm


if __name__ == "__main__":
    module = build()
    if "--bench" in sys.argv:
        replays = sys.argv[sys.argv.index("--bench") + 1:] or [str(ROOT/"tests/runs")]
        sys.exit(subprocess.run(["node", str(ROOT/"tools/verifier.mjs"), str(module), *replays]).returncode)
