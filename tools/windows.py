#!/usr/bin/env python3
"""Build BreezyAim.exe for Windows, on Windows or on Linux.

    python3 tools/windows.py                 # build/windows/BreezyAim.exe
    python3 tools/windows.py --libs          # only what `blood build` and `blood test` need on Windows

`blood build` links the C runtime as DLLs that Windows does not come with, so this takes Blood's LLVM IR and links it into one
file that needs nothing. On Windows run it from a Visual Studio x64 prompt with LLVM on PATH. On Linux it takes LLD and
mingw-w64-crt from the system or from `.tools` in the main checkout. That build is for trying things in Wine (tools/wine.py), not for
players.
"""
import argparse, concurrent.futures, contextlib, hashlib, os, pathlib, re, shutil, struct, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = ROOT / 'tools/windows'
OUT = ROOT / 'build/windows'
# Every worktree shares these, because most of the program is the same in all of them.
OBJECTS = pathlib.Path(os.environ.get('XDG_CACHE_HOME') or pathlib.Path.home() / '.cache') / 'breezyaim/windows-objects'
KEPT_OBJECTS = 2000  # About ten versions of the game, or 160 MB
TARGET = 'x86_64-pc-windows-msvc'
ON_WINDOWS = sys.platform == 'win32'


def run(*words, cwd=ROOT, env=None):
    subprocess.run([str(w) for w in words], cwd=cwd, check=True, env=env)


def kept_tool(pattern):
    """The newest match in the main checkout's .tools, which every worktree shares."""
    git = subprocess.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd=ROOT, capture_output=True, text=True)
    found = sorted(pathlib.Path(git.stdout.strip()).parent.glob(f'.tools/{pattern}')) if git.returncode == 0 else []
    return found[-1] if found else None


def tool(name):
    return shutil.which(name) or sys.exit(f'{name} is not on PATH. It comes with LLVM')


def linker():
    """lld-link, and the environment in which it finds its own libraries."""
    found = shutil.which('lld-link') or (None if ON_WINDOWS else kept_tool('lld-*/bin/lld-link')) or sys.exit('lld-link is missing. Install LLD')
    libraries = pathlib.Path(found).parent.parent / 'lib'
    return found, None if ON_WINDOWS else {**os.environ, 'LD_LIBRARY_PATH': f'{libraries}:{os.environ.get("LD_LIBRARY_PATH", "")}'}


def mingw_libs():
    system = pathlib.Path('/usr/x86_64-w64-mingw32/lib')
    return system if (system / 'crt2.o').exists() else kept_tool('mingw-w64-crt-*/lib') or sys.exit('Install mingw-w64-crt')


def make_libs():
    (OUT / 'lib').mkdir(parents=True, exist_ok=True)
    run(tool('llvm-dlltool'), '-m', 'i386:x86-64', '-d', HERE / 'vulkan-1.def', '-l', OUT / 'lib/vulkan-1.lib')


def compile_ir(ir, jobs):
    """Compile each file that no worktree has compiled before. Returns the objects in Blood's order."""
    notes = (ir / 'MANIFEST.txt').read_text().splitlines()
    flags = next(n[8:].split() for n in notes if n.startswith('cflags: '))
    # Link the C runtime into the program.
    flags = ['-fms-runtime-lib=static' if f == '-fms-runtime-lib=dll' else f for f in flags]
    clang = os.environ.get('CC') or tool('clang')
    # An update of Clang stays at the same path, but can make other code.
    recipe = ' '.join([subprocess.run([clang, '--version'], check=True, capture_output=True, text=True).stdout, *flags]).encode()
    OBJECTS.mkdir(parents=True, exist_ok=True)
    seen, wanted, work = set(), [], []
    native = [ir / n.split()[1] for n in notes if n.startswith('native-src: ')]
    for source in [*sorted(ir.glob('*.ll')), *native]:
        # `one` compiles these two kinds differently.
        to = OBJECTS / (hashlib.sha256(source.read_bytes() + source.suffix.encode() + recipe).hexdigest()[:32] + '.obj')
        wanted.append(to)
        if to in seen: continue
        seen.add(to)
        try: os.utime(to)  # Used just now, so it is among the last to go
        except FileNotFoundError: work.append((source, to))

    def one(pair):
        source, to = pair
        part = to.with_suffix(f'.{os.getpid()}.part')
        run(clang, '-c', *(flags if source.suffix == '.ll' else ['-O2', '-fms-extensions', f'--target={TARGET}']), source, '-o', part, cwd=ir)
        part.replace(to)

    print(f'Compiling {len(work)} of {len(wanted)} files', flush=True)
    with concurrent.futures.ThreadPoolExecutor(jobs) as pool: list(pool.map(one, work))
    trim()
    return wanted


def trim():
    """Delete the objects that were used longest ago, and what builds that were stopped left behind."""
    found = []
    for path in OBJECTS.iterdir():
        # Another worktree may be trimming too.
        with contextlib.suppress(FileNotFoundError): found.append((path.stat().st_mtime, path))
    found.sort(reverse=True)
    objects = [(when, path) for when, path in found if path.suffix == '.obj']
    parts = [(when, path) for when, path in found if path.suffix == '.part']
    # Nothing from the last hour goes, because a build may be about to link it.
    for when, path in [*objects[KEPT_OBJECTS:], *parts]:
        if when < time.time() - 3600: path.unlink(missing_ok=True)


def without_manifest(resources):
    """Blood's resources less its manifest, so that ours can go in. Each starts with its two sizes, then its type, on a multiple of 4."""
    out, at = b'', 0
    while at < len(resources):
        body, head = struct.unpack_from('<II', resources, at)
        end = at + (body + head + 3) // 4 * 4
        if struct.unpack_from('<HH', resources, at + 8) != (0xffff, 24): out += resources[at:end]
        at = end
    return out


def variant(name, release, key):
    """A copy of the source as another version, or one that trusts another key. For trying updates."""
    to = OUT / 'variant' / name
    shutil.rmtree(to, ignore_errors=True)
    listed = subprocess.run(['git', 'ls-files', '-co', '--exclude-standard', 'src', 'assets', 'tools/windows', 'package.*'], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    for name in listed.splitlines():
        if not (ROOT / name).exists(): continue
        (to / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, to / name)
    source, package = to / 'src/update.blood', to / 'package.blood'
    old = re.search(r'^const RELEASE: str = "(.*)"$', source.read_text(), re.M)[1]
    text = source.read_text()
    if key: text = re.sub(r'^const UPDATE_KEY: str = ".*"$', f'const UPDATE_KEY: str = "{key}"', text, flags=re.M)
    if release:
        text = text.replace(f'RELEASE: str = "{old}"', f'RELEASE: str = "{release}"')
        package.write_text(package.read_text().replace(f'version: "{old}"', f'version: "{release}"'))
    source.write_text(text)
    return to


def link(ir, objects, to):
    (OUT / 'blood.res').write_bytes(without_manifest((ir / 'blood0.res').read_bytes()))
    run(tool('llvm-rc'), '/FO', OUT / 'app.res', 'app.rc', cwd=HERE)
    listed = OUT / 'objects.rsp'
    listed.write_text('\n'.join(f'"{o.as_posix()}"' for o in objects))
    program, env = linker()
    words = [program, f'@{listed}', OUT / 'blood.res', OUT / 'app.res', f'/OUT:{to}', '/NOLOGO', '/ERRORLIMIT:0', '/Brepro', '/STACK:8388608', '/OPT:REF', '/OPT:SAFEICF', '/DEBUG:NONE',
        '/SUBSYSTEM:CONSOLE', '/DELAYLOAD:vulkan-1.dll', f'/LIBPATH:{OUT / "lib"}', 'vulkan-1.lib']
    system = ['kernel32', 'user32', 'gdi32', 'shell32', 'ole32', 'advapi32', 'bcrypt', 'ws2_32', 'synchronization']
    if ON_WINDOWS:
        words += ['/NODEFAULTLIB:msvcrt', '/NODEFAULTLIB:ucrt', '/NODEFAULTLIB:vcruntime', 'libcmt.lib', 'libucrt.lib', 'libvcruntime.lib', 'delayimp.lib', 'legacy_stdio_definitions.lib']
        words += [f'{s}.lib' for s in system]
    else:
        mingw = mingw_libs()
        run(tool('clang'), f'--target={TARGET}', '-c', HERE / 'wine.c', '-o', OUT / 'wine.obj')
        words += ['/lldmingw', '/NODEFAULTLIB', OUT / 'wine.obj', mingw / 'crt2.o']
        words += [mingw / f'lib{s}.a' for s in ['mingw32', 'mingwex', 'ucrt', 'delayimp', *system, 'ntdll']]
    run(*words, env=env)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--libs', action='store_true', help='only make the import library')
    p.add_argument('--jobs', type=int, default=min(6, os.cpu_count() or 1))
    p.add_argument('--release', help='build as this version, to try an update')
    p.add_argument('--key', help='trust updates signed with this key instead')
    p.add_argument('-o', '--out', default=str(OUT / 'BreezyAim.exe'))
    a = p.parse_args()
    if a.libs: make_libs()
    else: build(pathlib.Path(a.out).resolve(), a.jobs, a.release, a.key)


def make_ir(to, release=None, key=None):
    """Blood's part of building this program."""
    ir = OUT / 'ir' / to.stem
    shutil.rmtree(ir, ignore_errors=True)
    ir.parent.mkdir(parents=True, exist_ok=True)
    source = variant(to.stem, release, key) if release or key else ROOT
    run('blood', 'pkg', 'fetch', cwd=source)
    run('blood', 'build', '--target', TARGET, '--emit', 'ir', '-o', ir, cwd=source)
    return ir


def build(to, jobs=min(6, os.cpu_count() or 1), release=None, key=None):
    build_all({to: {'release': release, 'key': key}}, jobs)


def build_all(programs, jobs=min(6, os.cpu_count() or 1)):
    """Build several versions, given what differs in each. Blood uses about one core, so it can work on all of them at once."""
    make_libs()
    with concurrent.futures.ThreadPoolExecutor() as pool: made = list(pool.map(lambda p: make_ir(p[0], **p[1]), programs.items()))
    for to, ir in zip(programs, made):
        link(ir, compile_ir(ir, jobs), to)
        print(to, flush=True)


if __name__ == '__main__': main()
