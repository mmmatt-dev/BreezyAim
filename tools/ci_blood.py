#!/usr/bin/env python3
"""Install the Blood that package.blood asks for on a GitHub runner, for the workflows in .github/workflows."""
import hashlib, json, os, pathlib, re, shutil, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent


def get(url, headers={}):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as answer:
        return answer.read()


def main():
    version = re.search(r'^\s*toolchain: "(\d+\.\d+\.\d+)"', (ROOT / 'package.blood').read_text(encoding='utf-8'), re.M)[1]
    name = f'blood-{version}-' + {'win32': 'windows-x86_64.zip', 'darwin': 'macos-arm64.tar.gz'}.get(sys.platform, 'linux-x86_64.tar.gz')
    release = json.loads(get(f'https://api.github.com/repos/anomalyco/blood/releases/tags/v{version}', {'Authorization': f'Bearer {os.environ["GITHUB_TOKEN"]}'}))
    # Nobody can swap the files of an immutable release, so there is no need to keep their hashes here.
    if release.get('immutable') is not True: sys.exit(f'Blood {version} is not an immutable release, so its files could change')
    asset = next((a for a in release['assets'] if a['name'] == name), None) or sys.exit(f'Blood {version} has no {name}')
    data = get(asset['browser_download_url'])
    if asset['digest'] != 'sha256:' + hashlib.sha256(data).hexdigest(): sys.exit(f'{name} is not the file that was released')
    temp = pathlib.Path(os.environ['RUNNER_TEMP'])
    (temp / name).write_bytes(data)
    shutil.unpack_archive(temp / name, temp / 'blood', **({} if name.endswith('.zip') else {'filter': 'data'}))
    program = next(p for p in (temp / 'blood').rglob('blood.exe' if sys.platform == 'win32' else 'blood') if p.is_file())
    with open(os.environ['GITHUB_PATH'], 'a', encoding='utf-8') as f: f.write(f'{program.parent}\n')
    print(f'Installed Blood {version}')


main()
