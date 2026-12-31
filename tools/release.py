#!/usr/bin/env python3
"""Sign builds of the game and put them where players download them and the Windows version looks for updates.

    python3 tools/release.py key                       # once: make the signing key and print its public half
    python3 tools/release.py sign FILE...              # write build/release, ready to upload or to try with `serve`
    python3 tools/release.py serve                     # hand out build/release on this computer, to try an update
    python3 tools/release.py upload                    # send build/release to players. Needs `npx wrangler login`, or the key in `put`
    python3 tools/release.py web                       # send build/web and build/replay, the browser version and the replay viewer, to the website
    python3 tools/release.py next                      # the version to release now, for .github/workflows/release.yml

The key stays in ~/.config/breezyaim/update-key.pem, or where AIM_UPDATE_KEY says. Whoever has it can put a program on every player's
PC, and without it nobody can update the copies that are out there. The Release workflow has a copy in the
UPDATE_KEY secret on GitHub. Keep a backup offline and never commit it.
"""
import argparse, functools, hashlib, http.server, json, os, pathlib, re, shutil, subprocess, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'build/release'
KEY = pathlib.Path(os.environ.get('AIM_UPDATE_KEY') or pathlib.Path.home() / '.config/breezyaim/update-key.pem')
SOURCE = ROOT / 'src/update.blood'
BUCKET = 'breezyaim-releases'
SITE = 'https://breezyaim.com'
# What the program is made from. Tests are left out.
GAME = ['src', 'assets', 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'package.blood', 'package.lock', 'tools/windows', 'tools/windows.py', 'tools/package.py', 'server/public/install.sh', 'web', 'replay', 'tools/web.py', ':!src/**_tests.blood']
# The note about each build, the system in there, what the server calls the file, and its type. The first is the game by itself, which
# the Windows version updates itself with. The rest are what players install, and tools/package.py gives them these names.
BUILDS = [
    ('windows.json', 'windows-x64', 'BreezyAim-{}.exe', 'application/vnd.microsoft.portable-executable'),
    ('windows-setup.json', 'windows-x64-setup', 'BreezyAim-Setup-{}.exe', 'application/vnd.microsoft.portable-executable'),
    ('linux.json', 'linux-x64', 'BreezyAim-{}-linux-x64.tar.gz', 'application/gzip'),
    ('mac.json', 'macos-arm64', 'BreezyAim-{}.dmg', 'application/x-apple-diskimage'),
]


def openssl(*words, given=None):
    return subprocess.run(['openssl', *map(str, words)], input=given, check=True, capture_output=True).stdout


def public_half():
    """X and Y, which end the key's DER form."""
    return openssl('pkey', '-in', KEY, '-pubout', '-outform', 'DER')[-64:].hex()


def constant(name):
    return re.search(rf'^const {name}: str = "([^"]*)"$', SOURCE.read_text(), re.M)[1]


def following(version):
    first, second, third = map(int, version.split('.'))
    return f'{first}.{second}.{third + 1}'


def signature(message):
    """R and S, 32 bytes each. OpenSSL wraps them in DER as two numbers with their lengths."""
    der, at, out = openssl('dgst', '-sha256', '-sign', KEY, given=message), 2, b''
    for _ in range(2):
        size = der[at + 1]
        out += int.from_bytes(der[at + 2:at + 2 + size], 'big').to_bytes(32, 'big')
        at += 2 + size
    return out.hex()


def make_key():
    if KEY.exists(): sys.exit(f'{KEY} exists already. Players only trust updates signed with it, so it stays')
    KEY.parent.mkdir(parents=True, exist_ok=True)
    pem = openssl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256')
    with open(os.open(KEY, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as f: f.write(pem)
    print(f'Made {KEY}. Back it up offline.\nPut this in UPDATE_KEY in src/update.blood:\n{public_half()}')


def sign(files, version, trust):
    # Another key would be refused by every copy of the game, and a wrong version offered for ever.
    if public_half() != trust: sys.exit(f'{KEY} is not the key that the game trusts')
    chosen = []
    for path in files:
        if path.suffix == '.exe' and 'Setup' not in path.name:
            raw = path.read_bytes()
            if version.encode() not in raw or trust.encode() not in raw: sys.exit(f'{path} is not a build of {version} with this key')
            chosen.append((path, BUILDS[0]))
        else:
            # Packed up, so its bytes say nothing. tools/package.py asked the game inside for its version.
            build = next((b for b in BUILDS[1:] if b[2].format(version) == path.name), None) or sys.exit(f'{path} is not a build of {version}')
            chosen.append((path, build))
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    for path, (note, system, name, _) in chosen:
        raw, name = path.read_bytes(), name.format(version)
        (OUT / name).write_bytes(raw)
        payload = json.dumps({'system': system, 'version': version, 'file': name, 'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
        (OUT / note).write_text(json.dumps({'payload': payload, 'signature': signature(payload.encode())}) + '\n')
    print(f'Signed {version} in {OUT}')


def server(port, folder=None):
    class Releases(http.server.SimpleHTTPRequestHandler):
        def translate_path(self, path): return super().translate_path(path.removeprefix('/releases'))
        def log_message(self, *_): pass
    return http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Releases, directory=folder or OUT))


def serve(port):
    server_ = server(port)
    print(f'Start the older version with AIM_SERVER=http://127.0.0.1:{server_.server_port}', flush=True)
    try: server_.serve_forever()
    except KeyboardInterrupt: pass


def put(name, kind, file=None):
    file = file or OUT / name
    key = [os.environ.get(k) for k in ('CLOUDFLARE_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY')]
    if not all(key):
        return subprocess.run(['npx', 'wrangler', 'r2', 'object', 'put', f'{BUCKET}/{name}', '--remote', '--file', str(file), '--content-type', kind], cwd=ROOT / 'server', check=True)
    # Wrangler can't use a key that is only for one bucket. It goes in through stdin, because other programs can see the words.
    account, user, secret = key
    subprocess.run(['curl', '-sS', '--fail', '--retry', '3', '--aws-sigv4', 'aws:amz:auto:s3', '-K', '-', '-T', str(file), '-H', f'content-type: {kind}', f'https://{account}.r2.cloudflarestorage.com/{BUCKET}/{name}'],
        input=f'user = "{user}:{secret}"', text=True, check=True)
    print(f'Sent {name}')


def upload():
    builds = [b for b in BUILDS if (OUT / b[0]).exists()]
    if not builds: sys.exit('Sign a build first')
    # Each game before the note that names it, so that nobody is told of a file that isn't there yet. The Windows note goes last,
    # because `next` reads it: if anything fails before that, the next release sends them all again.
    for note, _, _, kind in reversed(builds):
        put(json.loads(json.loads((OUT / note).read_text())['payload'])['file'], kind)
        put(note, 'application/json')


def upload_web():
    folders = [(ROOT / 'build/web', 'play', 'aim.wasm'), (ROOT / 'build/replay', 'replay', 'replay.wasm')]
    for folder, _, code in folders:
        if not (folder / code).exists(): sys.exit('Build them first with tools/web.py --no-serve --fallback')
    # Older browsers would go on getting the last release's copies.
    if not all((ROOT / 'build/web' / f'{name}-fallback.wasm').exists() for name in ['aim', 'files']): sys.exit('Build them with --fallback too')
    # Each page last, so that it never asks for a file that isn't there yet. The server knows the types.
    for folder, where, _ in folders:
        for path in sorted(folder.iterdir(), key=lambda p: p.suffix == '.html'): put(f'{where}/{path.name}', 'application/octet-stream', path)


def output(*words):
    return subprocess.run(list(map(str, words)), cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def numbers(version):
    return tuple(map(int, version.split('.')))


def upcoming():
    """Print the version after the one players have, or nothing if they have this game already."""
    # Cloudflare's network refuses Python's usual name.
    with urllib.request.urlopen(urllib.request.Request(f'{SITE}/releases/windows.json', headers={'User-Agent': 'curl/8'}), timeout=30) as answer:
        live = json.loads(json.load(answer)['payload'])['version']
    if output('git', 'tag', '--list', f'v{live}') and not output('git', 'diff', '--name-only', f'v{live}', 'HEAD', '--', *GAME):
        return print(f'Players have {live}, and the game has not changed since', file=sys.stderr)
    ours = constant('RELEASE')
    print(f'version={ours if numbers(ours) > numbers(live) else following(live)}')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    does = p.add_subparsers(dest='do', required=True)
    does.add_parser('key')
    s = does.add_parser('sign')
    s.add_argument('files', type=pathlib.Path, nargs='+', help='BreezyAim.exe, and what tools/package.py packed')
    s.add_argument('--version', help='for builds that were made with --release')
    s.add_argument('--trust', help='the same for --key')
    does.add_parser('serve').add_argument('--port', type=int, default=8790)
    does.add_parser('upload')
    does.add_parser('web')
    does.add_parser('next')
    a = p.parse_args()
    if a.do == 'key': make_key()
    elif a.do == 'sign': sign(a.files, a.version or constant('RELEASE'), a.trust or constant('UPDATE_KEY'))
    elif a.do == 'serve': serve(a.port)
    elif a.do == 'web': upload_web()
    elif a.do == 'next': upcoming()
    else: upload()


if __name__ == '__main__': main()
