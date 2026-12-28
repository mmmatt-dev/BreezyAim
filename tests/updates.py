#!/usr/bin/env python3
"""Install what `tools/package.py` packed on Linux or a Mac, in a folder of its own, and offer it updates. It only takes those that we signed.

    python3 tests/updates.py

It makes a signing key of its own, so it can't show whether the real one still matches the game. `tools/release.py sign` checks that.
tests/windows.py does the same on Windows.
"""
import os, pathlib, shutil, subprocess, sys, tarfile, tempfile, time

import offers
from offers import check

ROOT = pathlib.Path(__file__).resolve().parent.parent
MAC = sys.platform == 'darwin'
INSIDE = 'Contents/MacOS/BreezyAim'


def run(*words, **how): return subprocess.run(list(map(str, words)), check=True, **how)


def packed():
    found = sorted((ROOT / 'build/package').glob('*.dmg' if MAC else '*.tar.gz'))
    if len(found) != 1: sys.exit('Expected one package in build/package. Run tools/package.py')
    return found[0]


def unpack(folder):
    """What is in the package, as a folder. Returns it and the program in there."""
    if not MAC:
        with tarfile.open(packed()) as t: t.extractall(folder, filter='data')
        return folder / 'BreezyAim'
    disk = folder.parent / 'disk'
    run('hdiutil', 'attach', '-quiet', '-nobrowse', '-readonly', '-mountpoint', disk, packed())
    try: run('ditto', disk / 'BreezyAim.app', folder / 'BreezyAim.app')
    finally: run('hdiutil', 'detach', '-quiet', '-force', disk)
    return folder / 'BreezyAim.app' / INSIDE


def with_program(folder, program, raw, to):
    """A copy of what is in the package, with another program."""
    shutil.copytree(folder, to, symlinks=True)
    (to / program.relative_to(folder)).write_bytes(raw)
    if MAC: run('codesign', '--force', '--sign', '-', to / 'BreezyAim.app', stderr=subprocess.DEVNULL)
    return to


def pack(folder, to):
    if MAC:
        for left in reversed(range(5)):
            if not subprocess.run(['hdiutil', 'create', '-quiet', '-ov', '-volname', 'BreezyAim', '-srcfolder', folder, '-fs', 'HFS+', '-format', 'UDZO', to]).returncode: break
            # Something else on the Mac can hold the new disk for a moment.
            time.sleep(3) if left else sys.exit('Could not make the disk image')
    else:
        with tarfile.open(to, 'w:gz') as t:
            for path in folder.iterdir(): t.add(path, path.name)
    return to


def main():
    # Linux reaches a home through a link on some systems, as macOS does with its folder for temporary files.
    with tempfile.TemporaryDirectory(prefix='BreezyAim für Spieler ') as temp:
        real = pathlib.Path(temp) / 'real'
        real.mkdir()
        here = pathlib.Path(temp) / 'link'
        here.symlink_to(real)
        updates(here)


def updates(here):
    files = here / 'files'
    files.mkdir()
    program = unpack(files)
    now = run(program, 'version', capture_output=True, text=True).stdout.strip()
    after = '9' + now[1:]
    trust = offers.own_key(here)
    raw = program.read_bytes()
    older = with_program(files, program, offers.edited(raw, trust), here / 'older')
    newer = with_program(files, program, offers.edited(raw, trust | {now: after}), here / 'newer')
    good, game, note = offers.signed(here, pack(newer, here / packed().name.replace(now, after)), after)
    junk = pack(with_program(files, program, b'#!/bin/sh\nexit 1\n', here / 'junk'), here / f'junk{packed().suffix}').read_bytes()

    def place(folder): return folder / 'Applications/BreezyAim.app' if MAC else folder / '.local/bin/breezyaim'
    def mine(folder): return place(folder) / INSIDE if MAC else place(folder)
    def play(folder, *words, **extra):
        env = {k: v for k, v in os.environ.items() if not k.startswith(('AIM_', 'XDG_'))} | {'HOME': str(folder), 'AIM_HOME': str(folder / 'data'), 'AIM_HEADLESS': '1', 'AIM_SOUND': 'null'} | extra
        done = subprocess.run([mine(folder), *words], env=env, capture_output=True, text=True, timeout=120)
        return done.returncode, done.stdout, done.stderr
    old, new = (older / program.relative_to(files)).read_bytes(), (newer / program.relative_to(files)).read_bytes()

    def install(folder):
        folder.mkdir()
        if MAC: run('ditto', older / 'BreezyAim.app', place(folder))
        else: run('sh', older / 'install.sh', env={'PATH': os.environ['PATH'], 'HOME': str(folder)}, stdout=subprocess.DEVNULL)

    def offer(name, offered, *words):
        folder = here / f'home {name}'
        install(folder)
        with offers.served(here / f'site {name}', offered) as site: return folder, *play(folder, 'update', *words, AIM_SERVER=site)

    def beside(folder): return sorted(p.name for p in place(folder).parent.iterdir())
    def unchanged(folder): return beside(folder) == [place(folder).name] and mine(folder).read_bytes() == old and not (folder / 'data/update').exists()
    folder = offers.try_all(offer, good, game, note, after, junk, unchanged)
    check('it is the new version', mine(folder).read_bytes() == new and play(folder, 'version')[1].strip() == after)
    kept = place(folder).with_name('.BreezyAim.old' if MAC else '.breezyaim.old')
    check('the version before is kept', (kept / INSIDE if MAC else kept).read_bytes() == old, beside(folder))
    check('nothing else is left behind', len(beside(folder)) == 2 and not (folder / 'data/update').exists(), beside(folder))
    if MAC: run('codesign', '--verify', '--deep', '--strict', place(folder))
    else: check('the desktop still knows the game', str(mine(folder)) in (folder / '.local/share/applications/breezyaim.desktop').read_text())
    play(folder, 'browse', AIM_SERVER='http://127.0.0.1:9')
    check('using it removes the version before', beside(folder) == [place(folder).name], beside(folder))

    # Where it can't be replaced, everything stays.
    folder = here / 'home locked'
    install(folder)
    place(folder).parent.chmod(0o555)
    try:
        with offers.served(here / 'site locked', good) as site: code, _, error = play(folder, 'update', AIM_SERVER=site)
        check('a locked folder is explained', code == 1 and ("won't let" in error or "can't change" in error) and unchanged(folder), error)
    finally: place(folder).parent.chmod(0o755)
    # A copy that wasn't installed says so, instead of replacing the one that was.
    if not MAC:
        alone = here / 'BreezyAim'
        shutil.copy2(older / 'BreezyAim', alone)
        done = subprocess.run([alone, 'update'], env={'PATH': os.environ['PATH'], 'HOME': str(folder), 'AIM_HOME': str(here / 'data')}, capture_output=True, text=True)
        check('a copy that was not installed leaves it alone', done.returncode == 1 and 'Only an installed game' in done.stderr, done.stderr)


if __name__ == '__main__': main()
