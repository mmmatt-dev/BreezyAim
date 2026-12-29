"""Build the check that a server runs on uploaded replays into build/verifier/verify.wasm.

Pass --bench to also time it with Node on the replays in tests/runs, or on the files and folders named after it.
"""
import subprocess
import sys

from web import ROOT, compile_wasm

OUT = ROOT/"build/verifier/verify.wasm"


def build():
    compile_wasm("aim.verify.verify", OUT)
    return OUT


if __name__ == "__main__":
    module = build()
    if "--bench" in sys.argv:
        replays = sys.argv[sys.argv.index("--bench") + 1:] or [str(ROOT/"tests/runs")]
        sys.exit(subprocess.run(["node", str(ROOT/"tools/verifier.mjs"), str(module), *replays]).returncode)
