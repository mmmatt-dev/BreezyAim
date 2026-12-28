"""What a server can offer the game as an update, for tests/windows.py and tests/updates.py. Only one of them should get in."""
import concurrent.futures, contextlib, hashlib, io, json, pathlib, sys, threading

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'tools'))
import release


def check(name, right, seen=''):
    print(f'{"ok  " if right else "FAIL"} {name}', '' if right else seen, flush=True)
    if not right: sys.exit(1)


def edited(raw, changes):
    """A program with other text in it, which is much quicker than building it again."""
    for old, new in changes.items():
        if len(old) != len(new) or raw.count(old.encode()) != 1: sys.exit(f'Expected {old} once in the game')
        raw = raw.replace(old.encode(), new.encode())
    return raw


def own_key(folder):
    """Sign with a key made for this test. Returns what turns a game into one that trusts it."""
    release.KEY = folder / 'key.pem'
    with contextlib.redirect_stdout(io.StringIO()): release.make_key()
    return {release.constant('UPDATE_KEY'): release.public_half()}


def signed(folder, file, after):
    """What the server has for this version: files by name, and the names of the game and its note."""
    release.OUT = folder / 'signed'
    with contextlib.redirect_stdout(io.StringIO()): release.sign([file], after, release.public_half())
    good = {p.name: p.read_bytes() for p in release.OUT.iterdir()}
    note = next(n for n in good if n.endswith('.json'))
    return good, next(n for n in good if n != note), note


def refused(good, game, note, after, junk):
    """What the game should turn down, and what it should say. An empty answer means that there is nothing newer. `junk` is a
    build whose program doesn't start."""
    note_ = json.loads(good[note])

    def resigned(**changes):
        payload = json.dumps(json.loads(note_['payload']) | changes)
        return json.dumps({'payload': payload, 'signature': release.signature(payload.encode())}).encode()

    def called(version): return game.replace(after, version)
    broken = bytearray(good[game])
    broken[len(broken) // 2] ^= 1
    return {
        'edited after signing': ({note: json.dumps(note_ | {'payload': note_['payload'].replace(after, '99.0.0')}).encode()}, 'not signed'),
        'unsigned': ({note: json.dumps({'payload': note_['payload']}).encode()}, 'not signed'),
        'damaged': ({game: bytes(broken)}, 'damaged'),
        'cut short': ({game: good[game][:-9]}, 'damaged'),
        'for another system': ({note: resigned(system='windows-arm64')}, "can't read"),
        'outside the folder': ({note: resigned(file=f'../{game}')}, "can't read"),
        'does not start': ({note: resigned(size=len(junk), sha256=hashlib.sha256(junk).hexdigest()), game: junk}, "doesn't start"),
        'claims another version': ({note: resigned(version='99.0.0', file=called('99.0.0')), called('99.0.0'): good[game]}, "doesn't start"),
        'older': ({note: resigned(version='0.0.1', file=called('0.0.1'))}, ''),
    }


@contextlib.contextmanager
def served(folder, files):
    """A server of releases with these files. Yields its address."""
    folder.mkdir()
    for name, raw in files.items(): (folder / name).write_bytes(raw)
    server = release.server(0, folder)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try: yield f'http://127.0.0.1:{server.server_port}'
    finally: server.shutdown()


def try_all(offer, good, game, note, after, junk, unchanged):
    """Offer everything to copies of the game, a few at a time. `offer` gives a folder, an exit code, and what the game said and
    complained about. `unchanged` says whether the game in a folder is still the old one and alone. Returns where the good one went in."""
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        waiting = {name: (pool.submit(offer, name, good | files), reason) for name, (files, reason) in refused(good, game, note, after, junk).items()}
        found = pool.submit(offer, 'only looking', good, '--check')
        installed = pool.submit(offer, 'updating', good)
    for name, (answer, reason) in waiting.items():
        folder, code, said, error = answer.result()
        right = reason in error and code == 1 if reason else code == 0 and json.loads(said)['updated'] is False
        check(f'update refused: {name}', right and unchanged(folder), error or said)
    folder, code, said, error = found.result()
    check('update found', code == 0 and json.loads(said)['newest'] == after and unchanged(folder), error or said)
    folder, code, said, error = installed.result()
    check('update installed', code == 0 and json.loads(said)['updated'] is True, error or said)
    return folder
