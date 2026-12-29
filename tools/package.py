#!/usr/bin/env python3
"""Pack the game for players to install, on the system that it is for.

    python3 tools/package.py                    # build/package/BreezyAim-VERSION-linux-x64.tar.gz or BreezyAim-VERSION.dmg
    python3 tools/package.py --release 1.2.3    # the same, as another version
    python tools/package.py                     # on Windows, build/package/BreezyAim-Setup-VERSION.exe from what tools/windows.py built

tools/release.py knows them by these names. On each system the installed game opens links to `breezyaim:` and `.breezy` files. Windows needs Inno Setup 6.
"""
import argparse, os, pathlib, plistlib, re, shutil, subprocess, sys, tarfile, tempfile, time

import windows

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'build/package'
# Ubuntu 24.04's. The game can't start on a system with an older one than it was linked for.
NEWEST_GLIBC = (2, 39)
# Their licences ask that every copy comes with them. tools/windows/setup.iss and tools/web.py add the same files.
NOTICES = [ROOT / 'LICENSE', ROOT / 'THIRD-PARTY-NOTICES.md']


def run(*words, **how):
    return subprocess.run([str(w) for w in words], check=True, **how)


def compile_game(release):
    source = windows.variant('package', release, None) if release else ROOT
    run('blood', 'pkg', 'fetch', cwd=source)
    game = OUT / 'BreezyAim'
    run('blood', 'build', '-o', game, cwd=source)
    return game, run(game, 'version', capture_output=True, text=True).stdout.strip()


def pack_linux(game, version):
    needs = run('objdump', '-T', game, capture_output=True, text=True, env={**os.environ, 'LC_ALL': 'C'}).stdout
    newest = max(tuple(map(int, v.split('.'))) for v in re.findall(r'GLIBC_([\d.]+)', needs))
    if newest > NEWEST_GLIBC: sys.exit(f'The game would need glibc {newest[0]}.{newest[1]}, which many players do not have')
    to = OUT / f'BreezyAim-{version}-linux-x64.tar.gz'

    def plain(info):
        info.uid = info.gid = 0
        info.uname = info.gname = ''
        info.mode = 0o644 if info.name in [n.name for n in NOTICES] else 0o755
        return info

    with tarfile.open(to, 'w:gz') as t:
        t.add(game, 'BreezyAim', filter=plain)
        t.add(ROOT / 'server/public/install.sh', 'install.sh', filter=plain)
        t.add(ROOT / 'assets/icon.png', 'breezyaim.png', filter=plain)
        for notice in NOTICES: t.add(notice, notice.name, filter=plain)
    return to


def pack_windows():
    found = shutil.which('iscc') or next((p for d in ('ProgramFiles(x86)', 'ProgramFiles') for p in pathlib.Path(os.environ.get(d, 'C:/')).glob('Inno Setup */ISCC.exe')), None)
    if not found: sys.exit('Install Inno Setup 6')
    game = windows.OUT / 'BreezyAim.exe'
    if not game.exists(): sys.exit('Build it first with tools/windows.py')
    version = run(game, 'version', capture_output=True, text=True).stdout.strip()
    run(found, '/Qp', f'/DVersion={version}', ROOT / 'tools/windows/setup.iss')
    return OUT / f'BreezyAim-Setup-{version}.exe', version


def pack_mac(game, version):
    disk = OUT / 'disk'
    app = disk / 'BreezyAim.app'
    inside = app / 'Contents'
    (inside / 'MacOS').mkdir(parents=True)
    (inside / 'Resources').mkdir()
    shutil.move(game, inside / 'MacOS/BreezyAim')
    for notice in NOTICES: shutil.copy(notice, inside / 'Resources')
    oldest = re.search(r'minos ([\d.]+)', run('otool', '-l', inside / 'MacOS/BreezyAim', capture_output=True, text=True).stdout)[1]
    with tempfile.TemporaryDirectory(suffix='.iconset') as icons:
        for size in 16, 32, 128, 256:
            for scale in 1, 2:
                if size * scale > 256: continue  # As large as the picture is
                name = f'icon_{size}x{size}{"@2x" if scale == 2 else ""}.png'
                run('sips', '-z', size * scale, size * scale, ROOT / 'assets/icon.png', '--out', pathlib.Path(icons) / name, stdout=subprocess.DEVNULL)
        run('iconutil', '-c', 'icns', icons, '-o', inside / 'Resources/icon.icns')
    (inside / 'Info.plist').write_bytes(plistlib.dumps({
        'CFBundleIdentifier': 'dev.mmmatt.breezyaim', 'CFBundleName': 'BreezyAim', 'CFBundleExecutable': 'BreezyAim', 'CFBundleIconFile': 'icon',
        'CFBundlePackageType': 'APPL', 'CFBundleInfoDictionaryVersion': '6.0', 'CFBundleShortVersionString': version, 'CFBundleVersion': version,
        'LSMinimumSystemVersion': oldest, 'LSApplicationCategoryType': 'public.app-category.games', 'NSHighResolutionCapable': True,
        # Links from the website's leaderboards
        'CFBundleURLTypes': [{'CFBundleURLName': 'dev.mmmatt.breezyaim', 'CFBundleURLSchemes': ['breezyaim']}],
        # Replays and scenario groups that players send each other
        'UTExportedTypeDeclarations': [{'UTTypeIdentifier': 'dev.mmmatt.breezyaim.replay', 'UTTypeDescription': 'BreezyAim file', 'UTTypeConformsTo': ['public.data'],
                                        'UTTypeIconFile': 'icon', 'UTTypeTagSpecification': {'public.filename-extension': ['breezy']}}],
        'CFBundleDocumentTypes': [{'CFBundleTypeName': 'BreezyAim file', 'CFBundleTypeRole': 'Viewer', 'LSHandlerRank': 'Owner',
                                   'CFBundleTypeIconFile': 'icon', 'LSItemContentTypes': ['dev.mmmatt.breezyaim.replay']}],
    }))
    # Without a certificate from Apple. It still has to cover the whole app, or macOS calls a download damaged.
    run('codesign', '--force', '--sign', '-', app)
    run('codesign', '--verify', '--strict', app)
    # Players drag the app onto the folder beside it.
    (disk / 'Applications').symlink_to('/Applications')
    to = OUT / f'BreezyAim-{version}.dmg'
    for left in reversed(range(5)):
        made = subprocess.run(['hdiutil', 'create', '-quiet', '-ov', '-volname', 'BreezyAim', '-srcfolder', disk, '-fs', 'HFS+', '-format', 'UDZO', to])
        if not made.returncode: return to
        # Something else on the Mac can hold the new disk for a moment.
        if left: time.sleep(3)
    sys.exit('Could not make the disk image')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--release', help='build as this version')
    a = p.parse_args()
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    if sys.platform == 'win32': to, version = pack_windows()
    else:
        game, version = compile_game(a.release)
        to = pack_mac(game, version) if sys.platform == 'darwin' else pack_linux(game, version)
    if a.release and version != a.release: sys.exit(f'Built {version} instead of {a.release}')
    print(f'Packed {version} in {to}')


if __name__ == '__main__': main()
