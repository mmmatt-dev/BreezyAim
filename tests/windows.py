#!/usr/bin/env python3
"""Check a Windows build without a window: that it starts, replays runs exactly, and only takes updates that we signed.

    python3 tests/windows.py            # builds it first with tools/windows.py. On Linux it runs in Wine, as tools/wine.py does
    python3 tests/windows.py --built    # the one in build/windows

It makes a signing key of its own, so it can't show whether the real one still matches the game. `tools/release.py sign` checks that.
"""
import argparse, contextlib, json, os, pathlib, shutil, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import offers, windows
from offers import check

HERE = windows.OUT / 'test'
env = {k: v for k, v in os.environ.items() if not k.startswith('AIM_')}
run_with = []
kept_open = contextlib.nullcontext
if not windows.ON_WINDOWS:
    import wine
    program, env = wine.prepare(env)
    run_with = [program]
    kept_open = lambda: wine.kept_open(program, env)


def play(exe, *words, **extra):
    done = subprocess.run([*run_with, str(exe), *words], env={**env, **extra}, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
    return done.returncode, done.stdout, ' '.join(line for line in done.stderr.splitlines() if line.startswith('aim:'))


def replays(exe):
    home = HERE / 'home'
    shutil.copytree(ROOT / 'tests/runs', home / 'runs')
    for run in sorted((home / 'runs').glob('*.aat')):
        code, said, error = play(exe, 'summary', run.stem, AIM_HOME=str(home))
        check(f'replay {run.stem}', code == 0 and json.loads(said)['verified'] is True, error or said)
    # Nothing may be left out because of where the game keeps its files by itself.
    code, said, error = play(exe, 'list')
    check('scenarios', code == 0 and 'Snapglide' in said, error or said)
    # Before the player has a run of their own.
    code, said, error = play(exe, 'bench', '--suite=play', '--seconds=0.5', '--repeat=1', '--json', AIM_HOME=str(HERE / 'new home'), AIM_HEADLESS='1')
    check('benchmark', code == 0 and json.loads(said)['result']['play']['fps'] > 0, error or said)


def updates(older, newer, after):
    good, game, note = offers.signed(HERE, newer, after)
    old = older.read_bytes()

    def offer(name, files, *words):
        """What a copy of the game says when a server of its own has this, and the folder it is in."""
        # Many players have spaces and letters beyond ASCII in theirs.
        folder = HERE / f'Spiele für {name}'
        folder.mkdir()
        shutil.copy2(older, folder / 'BreezyAim.exe')
        with offers.served(HERE / f'site {name}', files) as site: return folder, *play(folder / 'BreezyAim.exe', 'update', *words, AIM_SERVER=site, AIM_HOME=str(folder / 'home'))

    def unchanged(folder): return [p.name for p in folder.glob('*.exe')] == ['BreezyAim.exe'] and (folder / 'BreezyAim.exe').read_bytes() == old
    folder = offers.try_all(offer, good, game, note, after, b'MZ' + bytes(5000), unchanged)
    mine = folder / 'BreezyAim.exe'
    check('it is the new version', mine.read_bytes() == newer.read_bytes(), list(folder.iterdir()))
    check('the version before is kept', (folder / 'BreezyAim.old.exe').read_bytes() == old, list(folder.iterdir()))
    check('the new version runs', play(mine, 'version')[1].strip() == after, 'another version')

    def kept(key, *words): return subprocess.run([*run_with, 'reg', *words[:1], rf'HKCU\Software\Classes\{key}', *words[1:]], env=env, capture_output=True, text=True, errors='replace').stdout
    def used(): play(mine, 'browse', AIM_HEADLESS='1', AIM_SOUND='null', AIM_SERVER='http://127.0.0.1:9', AIM_HOME=str(folder / 'home'))
    command = r'BreezyAim.Replay\shell\open\command'
    if 'BreezyAim' in kept(command, 'query', '/ve'): sys.exit('The game is installed here, so this would change what opens its replays')
    used()
    check('using it removes the version before', not (folder / 'BreezyAim.old.exe').exists(), list(folder.iterdir()))
    check('a copy that was never installed leaves the registry alone', 'BreezyAim' not in kept(command, 'query', '/ve'), '')
    # What the installer leaves beside it.
    (folder / 'unins000.exe').write_bytes(b'')
    (folder / 'BreezyAim.old.exe').write_bytes(old)
    used()
    said = kept(command, 'query', '/ve')
    check('an updated game opens shared replays', 'BreezyAim.exe" open "%1"' in said and 'BreezyAim.Replay' in kept('.breezy', 'query', '/ve'), said)
    for key in 'BreezyAim.Replay', '.breezy': kept(key, 'delete', '/f')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--built', action='store_true', help='check the program that is there already')
    a = p.parse_args()
    shutil.rmtree(HERE, ignore_errors=True)
    HERE.mkdir(parents=True)
    exe = windows.OUT / 'BreezyAim.exe'
    if not a.built: windows.build(exe)
    older, newer = HERE / 'older.exe', HERE / 'newer.exe'
    trust = offers.own_key(HERE)
    with kept_open():
        now = play(exe, 'version')[1].strip()
        check('starts', now.count('.') == 2, play(exe, 'version'))
        after = '9' + now[1:]
        older.write_bytes(offers.edited(exe.read_bytes(), trust))
        newer.write_bytes(offers.edited(exe.read_bytes(), trust | {now: after}))
        replays(exe)
        updates(older, newer, after)


if __name__ == '__main__': main()
