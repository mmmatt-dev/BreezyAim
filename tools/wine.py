#!/usr/bin/env python3
"""Play the Windows version on Linux, in Wine.

    python3 tools/wine.py              # build it and open the scenario browser
    python3 tools/wine.py --update     # build a newer version too, so that the browser offers it
    python3 tools/wine.py -- list      # or run any command

Wine, LLD and mingw-w64-crt come from the system or from `.tools` in the main checkout. This Windows has its own scores and settings, in
~/.cache/breezyaim/wine. Input lag and sound in Wine say little about a real PC.
"""
import argparse, contextlib, hashlib, http.server, io, os, pathlib, shutil, subprocess, sys, threading, urllib.request, zipfile

import release, windows

HOME = pathlib.Path(os.environ.get('XDG_CACHE_HOME') or pathlib.Path.home() / '.cache') / 'breezyaim/wine'
# Real Windows comes with curl, which the game uses for everything online.
CURL = 'https://curl.se/windows/dl-8.24.0_5/curl-8.24.0_5-win64-mingw.zip'
CURL_SHA = '601c5d07538d7dfe3350f4c73c6ed6a49b21a6cf2c8d072fb609fb1cb8340042'


def add_curl(to):
    if to.exists(): return
    try:
        with urllib.request.urlopen(CURL, timeout=30) as answer: raw = answer.read()
    except OSError as error: return print(f'Leaderboards and updates need curl, which could not be downloaded: {error}')
    if hashlib.sha256(raw).hexdigest() != CURL_SHA: return print('The download of curl is not the expected one, so leaderboards and updates will not work')
    with zipfile.ZipFile(io.BytesIO(raw)) as z: name = next(n for n in z.namelist() if n.endswith('/bin/curl.exe')); to.write_bytes(z.read(name))


def prepare(env):
    """Wine, and an environment for it with a Windows of our own."""
    wine = shutil.which('wine') or windows.kept_tool('wine-*/usr/bin/wine') or sys.exit('Install Wine: sudo pacman -S --needed wine lld mingw-w64-crt')
    # Without these two it asks to install Mono and Gecko, which the game doesn't use.
    env = {'WINEDEBUG': '-all', 'WINEDLLOVERRIDES': 'mscoree,mshtml=', 'WINEPREFIX': str(HOME), **env}
    folder = pathlib.Path(env['WINEPREFIX'])
    folder.mkdir(parents=True, exist_ok=True)
    system = folder / 'drive_c/windows/system32'
    if not system.exists():
        print('Setting up Wine, which takes a few seconds the first time', flush=True)
        subprocess.run([wine, 'wineboot', '-i'], env=env, check=True)
    add_curl(system / 'curl.exe')
    return wine, env


@contextlib.contextmanager
def kept_open(wine, env):
    """Keep this Windows running meanwhile. It shuts down with its last program, and starting it again takes 4 seconds each time."""
    # It waits for a key, and ends when this closes its input, even if we crash.
    waiting = subprocess.Popen([wine, 'cmd', '/c', 'pause'], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    # Windows' own services keep the output of the program that they started with, so nothing else may start until this one has.
    waiting.stdout.read(1)
    try: yield
    finally:
        waiting.stdin.close()
        waiting.wait(30)
        waiting.stdout.close()


def offer_update(env):
    """Serve the next version, signed with a key made for this, and return the older one to start."""
    folder = windows.OUT / 'try-update'
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    release.KEY = folder / 'key.pem'
    release.OUT = folder / 'release'
    with contextlib.redirect_stdout(io.StringIO()): release.make_key()
    trust, now = release.public_half(), release.constant('RELEASE')
    after = release.following(now)
    windows.build_all({folder / 'BreezyAim.exe': {'key': trust}, folder / 'next.exe': {'release': after, 'key': trust}})
    release.sign(folder / 'next.exe', after, trust)
    server = release.server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env['AIM_SERVER'] = f'http://127.0.0.1:{server.server_port}'
    print(f'Playing {now}. Choose "Update to {after}" at the top of the browser', flush=True)
    return folder / 'BreezyAim.exe'


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--update', action='store_true', help='offer an update to try')
    p.add_argument('words', nargs='*', help='a command for the game')
    a = p.parse_args()
    wine, env = prepare(os.environ)
    if a.update: exe = offer_update(env)
    else:
        exe = windows.OUT / 'BreezyAim.exe'
        windows.build(exe)
    code = subprocess.run([wine, exe, *a.words], env=env).returncode
    if a.update:
        # The new version is a program of its own, and the server has to outlive it.
        subprocess.run([pathlib.Path(wine).parent / 'wineserver', '-w'], env=env)
    sys.exit(code)


if __name__ == '__main__': main()
