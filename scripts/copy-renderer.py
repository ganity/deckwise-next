"""Copy the renderer and its installed browser dependencies without touching DeckWise."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

SOURCE = Path('/home/jhz/code/train/deckwise-desktop-worktrees/courseware-stage-aware-scene')
REVISION = '4cd3d2978c3fbf586261ea503e1a1e38b6ccd0f4'

def git(*args):
    return subprocess.check_output(['git', *args], cwd=SOURCE)

def tracked():
    return [p.decode() for p in git('ls-tree', '-r', '--name-only', '-z', REVISION, '--', *TREES).split(b'\0') if p]
DEST = Path(__file__).resolve().parents[1] / 'renderer'
TREES = ['apps/desktop/src', 'packages/shared/src', 'packages/i18n/src',
         'packages/courseware-runtime/src', 'packages/courseware-runtime/assets',
         'packages/courseware-runtime/vendor',
         'packages/courseware-runtime/authoring-provenance.json',
         'apps/desktop/index.html', 'apps/desktop/courseware-player.html',
         'apps/desktop/resources/plugins', 'apps/desktop/resources/editor-host']

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def verify(local_only=False):
    manifest = json.loads((DEST / 'origin.json').read_text())
    for rel, sha in manifest['files'].items():
        assert digest(DEST / 'vendor' / rel) == sha, f'Copy changed: {rel}'
    if not local_only:
        assert manifest['commit'] == REVISION
        assert set(manifest['files']) == set(tracked()), 'Copy file list differs from source commit'
        for rel, sha in manifest['files'].items():
            assert hashlib.sha256(git('show', f'{REVISION}:{rel}')).hexdigest() == sha, f'Source differs: {rel}'
    print(f"Verified {len(manifest['files'])} local copies against the snapshot manifest.")
    links = [p for p in (DEST / 'node_modules').rglob('*') if p.is_symlink()]
    assert all(p.resolve().is_relative_to(DEST) for p in links), 'Dependency link escaped renderer directory'
    print(f'Verified {len(links)} dependency links stay inside renderer.')

def resolve(name, start):
    for directory in [start, *start.parents]:
        candidate = directory / 'node_modules' / name
        if (candidate / 'package.json').is_file():
            return candidate.resolve()
    return None

copied = {}

def link(target, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.symlink_to(os.path.relpath(target, path.parent), target_is_directory=True)

def dependency(source):
    source = source.resolve()
    if source in copied:
        return copied[source]
    info = json.loads((source / 'package.json').read_text())
    key = hashlib.sha256(str(source).encode()).hexdigest()[:16]
    target = DEST / 'node_modules' / '.snapshot' / key / 'node_modules' / info['name']
    copied[source] = target
    if not target.exists():
        shutil.copytree(source, target, ignore=shutil.ignore_patterns('node_modules', '.git'))
    optional = info.get('optionalDependencies', {})
    for name in dict.fromkeys([*info.get('dependencies', {}), *info.get('peerDependencies', {}), *optional]):
        if name.startswith('@pi-desktop/'):
            continue
        found = resolve(name, source)
        if found:
            link(dependency(found), target / 'node_modules' / name)
        elif name in info.get('dependencies', {}) and name not in optional:
            raise RuntimeError(f'Missing installed dependency {name} of {source}')
    return target

if '--verify' in sys.argv or '--verify-local' in sys.argv:
    verify(local_only='--verify-local' in sys.argv)
    sys.exit()

if (DEST / 'origin.json').exists():
    assert '--refresh' in sys.argv, 'Snapshot already exists; use --verify or --refresh.'
    previous = json.loads((DEST / 'origin.json').read_text())
    for rel, sha in previous['files'].items():
        assert digest(DEST / 'vendor' / rel) == sha, f'Refusing to overwrite edited copy: {rel}'
    for rel in set(previous['files']) - set(tracked()):
        (DEST / 'vendor' / rel).unlink()
DEST.mkdir(exist_ok=True)
files = {}
for rel in tracked():
    target = DEST / 'vendor' / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    contents = git('show', f'{REVISION}:{rel}')
    target.write_bytes(contents)
    files[rel] = hashlib.sha256(contents).hexdigest()

desktop = SOURCE / 'apps/desktop'
package = json.loads((desktop / 'package.json').read_text())
names = [name for name in package['devDependencies']
         if not name.startswith(('@pi-desktop/', '@earendil-', 'electron', '@types/ws'))]
names += ['typebox', 'zod', 'echarts', 'nanoid', 'saxes', 'svg-pathdata', 'tinycolor2', '@fontsource/abeezee']
versions = {}
for name in names:
    starts = [desktop, SOURCE / 'packages/shared', SOURCE / 'packages/courseware-runtime', SOURCE]
    found = next((p for start in starts if (p := resolve(name, start))), None)
    assert found, f'Missing {name}'
    target = dependency(found)
    link(target, DEST / 'node_modules' / name)
    versions[name] = json.loads((found / 'package.json').read_text())['version']
manifest = dict(source=str(SOURCE), commit=REVISION, files=files,
                dependencies=versions, copiedPackages=len(copied))
(DEST / 'origin.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
verify()
print(f'Copied {len(copied)} installed packages locally (no Electron, no source symlinks).')
