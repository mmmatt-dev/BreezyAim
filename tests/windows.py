#!/usr/bin/env python3
"""Check a Windows build without a window: that it starts, replays runs exactly, and only takes updates that we signed.

    python3 tests/windows.py            # builds it first with tools/windows.py. On Linux it runs in Wine, as tools/wine.py does
    python3 tests/windows.py --built    # the one in build/windows

It makes a signing key of its own, so it can't show whether the real one still matches the game. `tools/release.py sign` checks that.
"""
import argparse, concurrent.futures, contextlib, hashlib, io, json, os, pathlib, shutil, subprocess, sys, threading

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import release, windows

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


def edited(exe, to, changes):
    """A copy of the program with other text in it, which is much quicker than building it again."""
    raw = exe.read_bytes()
    for old, new in changes.items():
        if len(old) != len(new) or raw.count(old.encode()) != 1: sys.exit(f'Expected {old} once in {exe}')
        raw = raw.replace(old.encode(), new.encode())
    to.write_bytes(raw)


def check(name, right, seen):
    print(f'{"ok  " if right else "FAIL"} {name}', '' if right else seen, flush=True)
    if not right: sys.exit(1)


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
    release.OUT = HERE / 'signed'
    with contextlib.redirect_stdout(io.StringIO()): release.sign([newer], after, release.public_half())
    good = {p.name: p.read_bytes() for p in release.OUT.iterdir()}
    game, note = f'BreezyAim-{after}.exe', 'windows.json'
    signed = json.loads(good[note])

    def resigned(**changes):
        payload = json.dumps(json.loads(signed['payload']) | changes)
        return json.dumps({'payload': payload, 'signature': release.signature(payload.encode())}).encode()

    broken, junk = bytearray(good[game]), b'MZ' + bytes(5000)
    broken[len(broken) // 2] ^= 1
    # What the server hands out, and what the game should say. An empty answer means that there is nothing newer.
    refused = {
        'edited after signing': ({note: json.dumps(signed | {'payload': signed['payload'].replace(after, '99.0.0')}).encode()}, 'not signed'),
        'unsigned': ({note: json.dumps({'payload': signed['payload']}).encode()}, 'not signed'),
        'damaged': ({game: bytes(broken)}, 'damaged'),
        'cut short': ({game: good[game][:-9]}, 'damaged'),
        'for another system': ({note: resigned(system='windows-arm64')}, "can't read"),
        'outside the folder': ({note: resigned(file='../BreezyAim.exe')}, "can't read"),
        'does not start': ({note: resigned(size=len(junk), sha256=hashlib.sha256(junk).hexdigest()), game: junk}, "doesn't start"),
        'claims another version': ({note: resigned(version='99.0.0', file='BreezyAim-99.0.0.exe'), 'BreezyAim-99.0.0.exe': good[game]}, "doesn't start"),
        'older': ({note: resigned(version='0.0.1', file='BreezyAim-0.0.1.exe')}, ''),
    }
    old = older.read_bytes()

    def offer(name, files, *words):
        """What a copy of the game says when a server of its own has this, and the folder it is in."""
        # Many players have spaces and letters beyond ASCII in theirs.
        folder, site = HERE / f'Spiele für {name}', HERE / f'site {name}'
        folder.mkdir()
        site.mkdir()
        shutil.copy2(older, folder / 'BreezyAim.exe')
        for n, raw in (good | files).items(): (site / n).write_bytes(raw)
        server = release.server(0, site)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try: return folder, *play(folder / 'BreezyAim.exe', 'update', *words, AIM_SERVER=f'http://127.0.0.1:{server.server_port}', AIM_HOME=str(folder / 'home'))
        finally: server.shutdown()

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        waiting = {name: (pool.submit(offer, name, files), reason) for name, (files, reason) in refused.items()}
        found = pool.submit(offer, 'only looking', {}, '--check')
        installed = pool.submit(offer, 'updating', {})
    for name, (answer, reason) in waiting.items():
        folder, code, said, error = answer.result()
        right = reason in error and code == 1 if reason else code == 0 and json.loads(said)['updated'] is False
        left = sorted(p.name for p in folder.glob('*.exe'))
        check(f'update refused: {name}', right and left == ['BreezyAim.exe'] and (folder / 'BreezyAim.exe').read_bytes() == old, (left, error or said))
    folder, code, said, error = found.result()
    check('update found', code == 0 and json.loads(said)['newest'] == after and (folder / 'BreezyAim.exe').read_bytes() == old, error or said)
    folder, code, said, error = installed.result()
    mine = folder / 'BreezyAim.exe'
    check('update installed', code == 0 and json.loads(said)['updated'] is True and mine.read_bytes() == newer.read_bytes(), error or said)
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
    release.KEY = HERE / 'key.pem'
    with contextlib.redirect_stdout(io.StringIO()): release.make_key()
    exe = windows.OUT / 'BreezyAim.exe'
    if not a.built: windows.build(exe)
    older, newer = HERE / 'older.exe', HERE / 'newer.exe'
    # Trusts the key made here.
    trust = {release.constant('UPDATE_KEY'): release.public_half()}
    with kept_open():
        now = play(exe, 'version')[1].strip()
        check('starts', now.count('.') == 2, play(exe, 'version'))
        after = '9' + now[1:]
        edited(exe, older, trust)
        edited(exe, newer, trust | {now: after})
        replays(exe)
        updates(older, newer, after)


if __name__ == '__main__': main()
