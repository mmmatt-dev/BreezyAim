#!/usr/bin/env python3
"""Install what `tools/package.py` packed, as a player would. Then start it, replay runs exactly, and open links to replays and replays that someone shared.

On a Mac and on Windows a real link or file opens the game, which changes the computer it runs on, so that part only runs on GitHub's machines.
"""
import contextlib, hashlib, http.server, json, os, pathlib, shlex, shutil, subprocess, sys, tempfile, threading, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
PACKED = ROOT / 'build/package'
RUNS = ROOT / 'tests/runs'
ON_GITHUB = bool(os.environ.get('GITHUB_ACTIONS'))
GOOD, MISSING, GROUP, SCENARIO = 'a' * 32, 'b' * 32, 'c' * 16, 'd' * 16


def check(name, right, seen=''):
    print('ok  ' if right else 'FAIL', name, '' if right else seen, flush=True)
    if not right: sys.exit(1)


def packed(pattern):
    found = sorted(PACKED.glob(pattern))
    if len(found) != 1: sys.exit(f'Expected one {pattern} in {PACKED}. Run tools/package.py')
    return found[0]


@contextlib.contextmanager
def website():
    """A server with one replay on its leaderboard. Yields its address and what it was asked for."""
    asked, scene = [], next((RUNS / 'scenarios').glob('*.json'))
    # The run that was played on that scenario.
    run = next(p for p in RUNS.glob('*.aat') if bytes.fromhex(scene.stem) in p.read_bytes()[:200] or scene.stem.encode() in p.read_bytes()[:200])
    pages = {f'/api/runs/{GOOD}': run.read_bytes(), f'/api/boards/{scene.stem}/scene': scene.read_bytes(),
             f'/api/groups/{GROUP}': b'{"breezy":"group","version":1,"id":"linked-1","name":"From a link","members":[{"builtin":"snapglide"}]}',
             f'/api/scenarios/{SCENARIO}': b'{"id":"linked-2","name":"Linked scenario","pattern":[{"way":"sideways","limit":600,"moves":[{"name":"slide","speed":400,"seconds":1,"accel":1200,"turn":1}]}]}'}
    if sys.platform == 'linux':
        game = packed('*.tar.gz')
        payload = json.dumps({'system': 'linux-x64', 'version': '0.0.0', 'file': game.name, 'size': game.stat().st_size, 'sha256': hashlib.sha256(game.read_bytes()).hexdigest()})
        pages |= {'/releases/linux.json': json.dumps({'payload': payload, 'signature': '00'}).encode(), f'/releases/{game.name}': game.read_bytes()}

    class Page(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            found = pages.get(self.path)
            body = found or b'{"error":"There is no such run"}'
            self.send_response(200 if found else 404)
            self.send_header('content-length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_): pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try: yield f'http://127.0.0.1:{server.server_port}', asked, pages
    finally: server.shutdown()


def until(name, right, seconds=40):
    end = time.time() + seconds
    while not (done := right()) and time.time() < end: time.sleep(.2)
    check(name, done)


def plain(home, **extra):
    return {k: v for k, v in os.environ.items() if not k.startswith('AIM_')} | {'AIM_HOME': str(home), 'AIM_SOUND': 'null'} | extra


def play(game, *words, home, right=True, **extra):
    # From another folder, as when it is opened from its icon.
    done = subprocess.run([*game, *words], cwd=pathlib.Path(sys.executable).anchor, env=plain(home, AIM_HEADLESS='1', **extra), capture_output=True, text=True, encoding='utf-8', timeout=120)
    check(' '.join(map(str, words)), (done.returncode == 0) is right, done.stderr)
    return done.stdout if right else done.stderr


def try_game(game, folder, site, asked):
    print('    version', play(game, 'version', home=folder / 'home').strip())
    shutil.copytree(RUNS, folder / 'home/runs')
    for run in sorted((folder / 'home/runs').glob('*.aat')):
        check('replays exactly', json.loads(play(game, 'summary', run.stem, home=folder / 'home'))['verified'] is True)
    check('has scenarios', 'Snapglide' in play(game, 'list', home=folder / 'new home'))
    bench = json.loads(play(game, 'bench', '--suite=play', '--seconds=0.5', '--repeat=1', '--json', home=folder / 'new home'))
    check('has frames', bench['result']['play']['fps'] > 0)
    # A shared run opens without its scenario, and leaves nothing behind.
    shared = folder / 'from a friend' / 'Größe 1.breezy'
    shared.parent.mkdir()
    play(game, 'share', 'latest', f'--path={shared}', home=folder / 'home')
    friend = folder / 'home of a friend'
    check('a shared run replays exactly', json.loads(play(game, 'summary', shared, home=friend))['verified'] is True)
    play(game, 'open', shared, home=friend)
    if sys.platform != 'win32': play(game, 'open', shared.as_uri(), home=friend)
    check('it is not one of the runs here', json.loads(play(game, 'runs', home=friend)) == [])
    broken = folder / 'broken.breezy'
    broken.write_bytes(shared.read_bytes()[:-1])
    check('a damaged one is explained', 'Damaged replay' in play(game, 'open', broken, home=friend, right=False))
    # A scenario group opens too, and asks before it saves anything. Without a window nobody says yes.
    group = folder / 'from a friend' / 'Größe 2.breezy'
    play(game, 'export-group', 'Breezy', f'--path={group}', home=folder / 'home')
    group.write_text(group.read_text().replace('"name": "Breezy"', '"name": "From a friend"').replace('"id": "', '"id": "x-'), encoding='utf-8')
    play(game, 'open', group, home=friend)
    check('a group is not added without asking', not (friend / 'groups.json').exists())
    check('a group is added', json.loads(play(game, 'import-group', group, home=friend))['group'] == 'From a friend')
    group.write_bytes(group.read_bytes()[:-20])
    check('a damaged group is explained', 'not a BreezyAim group' in play(game, 'open', group, home=friend, right=False))
    # Links, and what a hostile page could send.
    # A link to one, from the website and as players send it.
    play(game, 'open', f'breezyaim://group/{GROUP}', home=friend, AIM_SERVER=site)
    check('it asked the server for the group', f'/api/groups/{GROUP}' in asked, asked)
    check('a linked group is added', json.loads(play(game, 'import-group', f'{site}/g/{GROUP}', home=friend, AIM_SERVER=site))['group'] == 'From a link')
    play(game, 'import-group', f'https://example.com/g/{GROUP}', home=friend, right=False, AIM_SERVER=site)
    asked.clear()
    play(game, 'open', f'breezyaim://scenario/{SCENARIO}?size=150&seed=42', home=friend, AIM_SERVER=site)
    check('it asked the server for the scenario', asked == [f'/api/scenarios/{SCENARIO}'], asked)
    check('a scenario is not added without asking', not list((friend / 'scenarios').glob('linked-2*')))
    said = json.loads(play(game, 'import', f'{site}/s/{SCENARIO}?size=150&seed=42', home=friend, AIM_SERVER=site))
    check('a linked scenario is added', said['saved'] and said['seed'] == 42 and said['setup']['size'] == 150, said)
    asked.clear()
    for link in ('scenario/snapglide?speed=80&seed=42', 'group/swiftglide,snapglide?name=Warm%20up'): play(game, 'open', f'breezyaim://{link}', home=friend, AIM_SERVER=site)
    said = json.loads(play(game, 'share-scenario', 'snapglide', '--speed=80', '--seed=42', home=friend, AIM_SERVER=site))
    check('built-in scenarios need no server', said['link'] == f'{site}/s/snapglide?speed=80&seed=42' and not asked, [said, asked])
    play(game, 'open', f'breezyaim://replay/{GOOD}', home=folder / 'new home', AIM_SERVER=site)
    check('the link fetched the run and its scenario', len(asked) == 2 and asked[0] == f'/api/runs/{GOOD}', asked)
    # At a moment, and to play the same scenario.
    play(game, 'open', f'breezyaim://replay/{GOOD}?t=12.5', home=folder / 'new home', AIM_SERVER=site)
    for link in (f'breezyaim://play/{GOOD}', f'breezyaim://play/{GOOD}/same-seed'):
        asked.clear()
        play(game, 'open', link, home=folder / 'new home', AIM_SERVER=site)
        check('the game asked for the run to play', f'/api/runs/{GOOD}' in asked, asked)
    # Commands that look at a run take its page.
    for page in (f'{site}/replay/{GOOD}?t=12.5', f'breezyaim://replay/{GOOD}'):
        for command in ('summary', 'moments', 'turns', 'technique'): json.loads(play(game, command, page, home=friend, AIM_SERVER=site))
        json.loads(play(game, 'window', page, '1000', '1050', home=friend, AIM_SERVER=site))
        json.loads(play(game, 'watch', page, home=friend, AIM_SERVER=site))
    check('a linked run is not one of the runs here', json.loads(play(game, 'runs', home=friend)) == [])
    play(game, 'summary', f'https://example.com/replay/{GOOD}', home=friend, right=False, AIM_SERVER=site)
    said = play(game, 'open', f'breezyaim://replay/{MISSING}', home=folder / 'new home', right=False, AIM_SERVER=site)
    check('a missing run is explained', 'There is no such run' in said, said)
    asked.clear()
    for bad in (['breezyaim://replay/../../me'], ['breezyaim://play/../me'], [f'breezyaim://play/{GOOD}/x'], ['breezyaim://scenario/../me'], ['breezyaim://scenario/snapglide?speed=80&open=true'], ['breezyaim://group/snapglide,../me'], ['breezyaim://replay/', '--help'], ['--help']): play(game, 'open', *bad, home=folder / 'new home', right=False, AIM_SERVER=site)
    check('bad links ask for nothing', not asked, asked)


def linux(folder):
    # What a person has by then: a home with a space, and nothing in it.
    home = folder / 'home of a player'
    home.mkdir()
    env = {**plain(folder / 'home'), 'HOME': str(home)}
    env.pop('XDG_DATA_HOME', None)
    game, entry = home / '.local/bin/breezyaim', home / '.local/share/applications/breezyaim.desktop'
    script = ROOT / 'server/public/install.sh'
    with website() as (site, asked, pages):
        def install(*words, right=True, **how):
            done = subprocess.run(['sh', *words], env={**env, 'BREEZYAIM_SITE': site}, capture_output=True, text=True, **how)
            check(' '.join(words) or 'install.sh through a pipe', (done.returncode == 0) is right, done.stdout + done.stderr)
            return done.stdout + done.stderr

        # As `curl | sh` runs it, in a folder that has something else by the same name.
        (folder / 'BreezyAim').write_text('not the game')
        install(input=script.read_text(), cwd=folder)
        check('installed from the website', game.exists() and len(asked) == 2, asked)
        name = next(p for p in pages if p.endswith('.tar.gz'))
        kept = pages[name]
        pages[name] = kept[:-1] + b'!'
        before = game.read_bytes()
        check('a damaged download is refused', 'damaged' in install(input=script.read_text(), right=False) and game.read_bytes() == before)
        unpacked = folder / 'unpacked'
        unpacked.mkdir()
        subprocess.run(['tar', '-xf', packed('*.tar.gz'), '-C', unpacked], check=True)
        asked.clear()
        install('install.sh', cwd=unpacked)
        check('installed from the download', not asked, asked)
        notices = home / '.local/share/doc/breezyaim'
        check('comes with the licences', sorted(p.name for p in notices.iterdir()) == ['LICENSE', 'THIRD-PARTY-NOTICES.md'])
        if shutil.which('desktop-file-validate'): subprocess.run(['desktop-file-validate', entry], check=True)
        # The command that the desktop runs.
        line = next(l for l in entry.read_text().splitlines() if l.startswith('Exec='))
        command = shlex.split(line.removeprefix('Exec='))
        check('the desktop passes the link', command[-2:] == ['open', '%u'], command)
        try_game(command[:-2], folder, site, asked)
        if shutil.which('xdg-mime') and shutil.which('update-mime-database'):
            def ask(*words, **how): return subprocess.run(['xdg-mime', 'query', *words], env={**env, 'XDG_CURRENT_DESKTOP': 'X-Generic', **how}, capture_output=True, text=True).stdout.strip()
            check('the desktop opens shared replays with the game', ask('default', 'application/x-breezyaim-replay') == 'breezyaim.desktop')
            # Only GLib and the likes of it read the new type. `file` guesses from what is inside.
            if shutil.which('gio'):
                kind = subprocess.run(['gio', 'info', '-a', 'standard::content-type', folder / 'from a friend/Größe 1.breezy'], env=env, capture_output=True, text=True).stdout
                check('and knows them by their name', 'application/x-breezyaim-replay' in kind, kind)
        install('install.sh', '--uninstall', cwd=unpacked)
        check('uninstalled', not game.exists() and not entry.exists() and not list(home.rglob('breezyaim.*')) and not notices.exists())


def mac(folder):
    # macOS only sends links to apps in the usual places. Never replace the game on someone's own Mac.
    disk, app = folder / 'disk', (pathlib.Path('/') if ON_GITHUB else folder) / 'Applications/BreezyAim.app'
    subprocess.run(['hdiutil', 'attach', '-quiet', '-nobrowse', '-readonly', '-mountpoint', disk, packed('*.dmg')], check=True)
    try:
        check('the disk has Applications to drag to', os.readlink(disk / 'Applications') == '/Applications')
        subprocess.run(['ditto', disk / 'BreezyAim.app', app], check=True)
    finally: subprocess.run(['hdiutil', 'detach', '-quiet', '-force', disk], check=True)
    subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
    with website() as (site, asked, _):
        try_game([app / 'Contents/MacOS/BreezyAim'], folder, site, asked)
        if not ON_GITHUB: return
        asked.clear()
        # The first opens the game. The second goes to the same one.
        first = ['open', '--env', f'AIM_SERVER={site}', '--env', f'AIM_HOME={folder / "new home"}', '--env', 'AIM_SOUND=null', f'breezyaim://replay/{MISSING}']
        until('macOS knows the link', lambda: subprocess.run(first).returncode == 0)
        until('a link opens the game', lambda: f'/api/runs/{MISSING}' in asked)
        time.sleep(2)
        subprocess.run(['open', f'breezyaim://replay/{GOOD}'], check=True)
        until('a link reaches the open game', lambda: any('/scene' in a for a in asked))
        time.sleep(3)
        # A replay stays on screen until the player leaves it, so the next one has to replace it.
        shared = folder / 'from a friend/Größe 1.breezy'
        def reaches(name, *words):
            # macOS notes when a file is read if it changed since the last time, which shows that the game got it.
            os.utime(shared, (1e9, 1.1e9))
            time.sleep(2)
            check('nobody else reads it', shared.stat().st_atime == 1e9)
            subprocess.run([*words, shared], check=True)
            until(name, lambda: shared.stat().st_atime > 1.1e9)
            time.sleep(3)
        reaches('a shared replay replaces the one on screen', 'open')
        asked.clear()
        subprocess.run(['open', f'breezyaim://replay/{GOOD}'], check=True)
        until('and a link replaces that', lambda: any('/scene' in a for a in asked))
        time.sleep(3)
        def close():
            check('the game stays open', subprocess.run(['pkill', '-f', 'BreezyAim.app/Contents/MacOS/BreezyAim']).returncode == 0)
            until('it closes', lambda: subprocess.run(['pgrep', '-f', 'BreezyAim.app/Contents/MacOS/BreezyAim'], capture_output=True).returncode == 1)
        close()
        # A double-click on a shared replay.
        ask = 'ObjC.import("AppKit"); function run(a) { return $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(a[0])).path.js }'
        opener = subprocess.run(['osascript', '-l', 'JavaScript', '-e', ask, shared], capture_output=True, text=True)
        check('macOS opens shared replays with the game', opener.stdout.strip() == str(app), opener.stdout + opener.stderr)

        reaches('a shared replay opens a closed game', *first[:-1])
        close()


def windows(folder):
    if not ON_GITHUB: sys.exit('This would install the game here, so it only runs on GitHub')
    import winreg
    subprocess.run([packed('BreezyAim-Setup-*.exe'), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], check=True, timeout=120)
    place = pathlib.Path(os.environ['LOCALAPPDATA']) / 'Programs/BreezyAim'
    shortcut = pathlib.Path(os.environ['APPDATA']) / 'Microsoft/Windows/Start Menu/Programs/BreezyAim.lnk'
    check('installed for this user', (place / 'BreezyAim.exe').exists() and shortcut.exists())
    with website() as (site, asked, _):
        try_game([str(place / 'BreezyAim.exe')], folder, site, asked)
        asked.clear()
        os.environ.update(plain(folder / 'new home', AIM_HEADLESS='1', AIM_SERVER=site))
        os.startfile(f'breezyaim://replay/{GOOD}')
        until('a link opens the game', lambda: any('/scene' in a for a in asked))
        time.sleep(2)
        # As a double-click does it, but waiting for the game. A damaged one shows that it was really read.
        for name, code in ('from a friend/Größe 1.breezy', 0), ('broken.breezy', 1):
            ask = f"(Start-Process -FilePath '{folder / name}' -Wait -PassThru).ExitCode"
            done = subprocess.run(['powershell', '-NoProfile', '-Command', ask], capture_output=True, text=True, timeout=120)
            check(f'Windows opens {name} with the game', done.stdout.strip() == str(code), done.stdout + done.stderr)
    subprocess.run([next(place.glob('unins*.exe')), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], check=True, timeout=120)
    # It carries on from a copy of itself.
    until('uninstalled', lambda: not (place / 'BreezyAim.exe').exists() and not shortcut.exists())
    for key in 'breezyaim', '.breezy', 'BreezyAim.Replay':
        try: winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf'Software\Classes\{key}').Close(); left = True
        except FileNotFoundError: left = False
        check(f'{key} is no longer registered', not left)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='BreezyAim für Spieler ', ignore_cleanup_errors=True) as at: {'linux': linux, 'darwin': mac, 'win32': windows}[sys.platform](pathlib.Path(at).resolve())
