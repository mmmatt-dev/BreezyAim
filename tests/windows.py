#!/usr/bin/env python3
"""Check a Windows build without a window: that it starts, replays runs exactly, backs up and restores, and only takes updates that we signed.

    python3 tests/windows.py            # builds it first with tools/windows.py. On Linux it runs in Wine, as tools/wine.py does
    python3 tests/windows.py --built    # the one in build/windows

It makes a signing key of its own, so it can't show whether the real one still matches the game. `tools/release.py sign` checks that.
"""
import argparse, contextlib, json, os, pathlib, shutil, struct, subprocess, sys, threading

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
    for run in sorted((home / 'runs').glob('*.breezy')):
        code, said, error = play(exe, 'summary', run.stem, AIM_HOME=str(home))
        check(f'replay {run.stem}', code == 0 and json.loads(said)['verified'] is True, error or said)
    # Nothing may be left out because of where the game keeps its files by itself.
    code, said, error = play(exe, 'list')
    check('scenarios', code == 0 and 'Snapglide' in said, error or said)
    # Before the player has a run of their own.
    code, said, error = play(exe, 'bench', '--suite=play', '--seconds=0.5', '--repeat=1', '--json', AIM_HOME=str(HERE / 'new home'), AIM_HEADLESS='1')
    check('benchmark', code == 0 and json.loads(said)['result']['play']['fps'] > 0, error or said)


def agents(exe):
    """An agent gets answers while a window is open. Windows can hold up a new program while something reads our input."""
    ask = lambda id, tool, **args: json.dumps({'jsonrpc': '2.0', 'id': id, 'method': 'tools/call', 'params': {'name': tool, 'arguments': args,
        '_meta': {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}}}}) + '\n'
    game = subprocess.Popen([*run_with, str(exe), 'mcp'], env={**env, 'AIM_HOME': str(HERE / 'agent home'), 'AIM_HEADLESS': '1'},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding='utf-8')
    late = threading.Timer(120, game.kill)
    late.start()
    # The connection stays open until both answers are here, so the server is reading all along.
    game.stdin.write(ask(1, 'benchmark', suite='play', seconds=0.5, start=1, repeat=1) + ask(2, 'list_scenarios'))
    game.stdin.flush()
    said = [json.loads(game.stdout.readline() or '{}') for _ in range(2)]
    check('agents get answers while a window is open', [m.get('id') for m in said] == [2, 1] and not any(m['result'].get('isError') for m in said), str(said)[:500])
    game.stdin.close()
    check('the server for agents closes with their app', game.wait(30) == 0)
    late.cancel()


def backups(exe):
    """Back up, restore and move the data folder, with a user folder like many players have. Nothing here touches the real one."""
    person = HERE / 'Jürgen Groß'
    usual, moved = person / 'Local/breezyaim', person / 'Stick'
    shutil.copytree(ROOT / 'tests/runs', usual / 'runs')
    moved.mkdir()
    runs = {p.name: p.read_bytes() for p in (usual / 'runs').glob('*.breezy')}
    def same(folder): return {p.name: p.read_bytes() for p in (folder / 'runs').glob('*.breezy')} == runs

    file, new = person / 'all.breezybackup', person / 'new'
    code, said, error = play(exe, 'backup', f'--path={file}', AIM_HOME=str(usual))
    check('back up', code == 0 and json.loads(said)['runs'] == len(runs), error or said)
    for _ in range(2):
        code, said, error = play(exe, 'restore', str(file), AIM_HOME=str(new))
        check('restore', code == 0 and same(new) and not (new / 'restore-unfinished.json').exists(), error or said)

    # Wine has a user folder of its own whatever it is told, which can have someone's scores in it.
    own = {'LOCALAPPDATA': windows_path(usual.parent), 'USERPROFILE': windows_path(person)}
    code, said, error = play(exe, 'data-folder', **own)
    if code or json.loads(said)['folder'] != own['LOCALAPPDATA'] + r'\breezyaim': return print('skipped: the data folder, because LOCALAPPDATA has no effect here')
    code, said, error = play(exe, 'data-folder', f'--folder={windows_path(moved)}', **own)
    check('move the data folder', code == 0 and same(moved) and same(usual), error or said)
    check('the game uses it', json.loads(play(exe, 'data-folder', **own)[1])['from'] == 'chosen', '')
    moved.rename(person / 'Away')
    code, said, error = play(exe, 'runs', **own)
    check('a missing data folder is no empty library', code == 1 and "isn't there" in error and not moved.exists(), error or said)
    code, said, error = play(exe, 'data-folder', '--usual', **own)
    check('back to the usual folder', code == 0 and json.loads(said)['from'] == 'usual', error or said)


def windows_path(path): return str(path) if windows.ON_WINDOWS else 'Z:' + str(path).replace('/', '\\')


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
        icon = (ROOT / 'assets/icon.ico').read_bytes()
        size, at = struct.unpack_from('<II', icon, 6 + 8)
        check('has our icon', icon[at:at + size] in exe.read_bytes())
        after = '9' + now[1:]
        older.write_bytes(offers.edited(exe.read_bytes(), trust))
        newer.write_bytes(offers.edited(exe.read_bytes(), trust | {now: after}))
        replays(exe)
        agents(exe)
        backups(exe)
        updates(older, newer, after)


if __name__ == '__main__': main()
