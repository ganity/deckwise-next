"""Download the pinned official NSH release into this project; never runs Cargo or an installer."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
from pathlib import Path
import platform
import re
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = 'v0.8.0'
CACHE = ROOT / '.tools' / 'downloads' / VERSION
CACHE.mkdir(parents=True, exist_ok=True)
MACHINE = platform.machine().lower()
MACHINE = {'amd64': 'x86_64', 'aarch64': 'arm64'}.get(MACHINE, MACHINE)
PLATFORM = {'darwin': 'macos', 'win32': 'windows'}.get(sys.platform, sys.platform)
RELEASES = {
    ('linux', 'x86_64'): ('nsh-linux-x86_64.tar.gz', 149205971, 'fe6790b05448eae72c31638d998022c11053e5eeca8d01f3a846088e8d266f8c'),
    ('macos', 'arm64'): ('nsh-macos-arm64.tar.gz', 102962711, 'b1e2c66a6bc33ccfc46d32fddf1ff7c28afa4cb77634524b5e614a0cbb6d2dd9'),
    ('macos', 'x86_64'): ('nsh-macos-x86_64.tar.gz', 84434953, '3389b7a3ac5da147394370837928f2ce24ce5e2359230693af1368c719231587'),
    ('windows', 'arm64'): ('nsh-windows-arm64.zip', 79886637, '723c940e0de555f531cd8907455e140cc5024668005cccb94ab63f6bf44bb15d'),
    ('windows', 'x86_64'): ('nsh-windows-x86_64.zip', 157756193, 'fb6fcd2b3822572dfbfe55170c3b1013b41209948bc19a164e53e102bd5d5761'),
}
try:
    NAME, SIZE, EXPECTED_SHA256 = RELEASES[(PLATFORM, MACHINE)]
except KeyError:
    raise SystemExit(f'No pinned NSH {VERSION} release for {PLATFORM} {MACHINE}')
URL = f'https://github.com/longbridge/nsh/releases/download/{VERSION}/{NAME}'
CHUNK = 1024 * 1024
ARCHIVE = CACHE / NAME
INSTALL_ROOT = ROOT / '.tools' / f'nsh-{VERSION}'


def request(url, headers=None):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=120)


expected = EXPECTED_SHA256
assert re.fullmatch(r'[0-9a-f]{64}', expected), 'Invalid release checksum'


def download(index):
    start = index * CHUNK
    end = min(start + CHUNK, SIZE) - 1
    part = CACHE / f'{NAME}.{CHUNK}.{index:03d}.part'
    if part.exists() and part.stat().st_size == end - start + 1:
        return part
    for attempt in range(3):
        try:
            with request(URL, {'Range': f'bytes={start}-{end}', 'Accept-Encoding': 'identity'}) as response:
                assert response.status == 206, 'Server did not honor range'
                assert response.headers.get('Content-Range') == f'bytes {start}-{end}/{SIZE}', 'Wrong range'
                with part.open('wb') as output:
                    while data := response.read(256 * 1024):
                        output.write(data)
            assert part.stat().st_size == end - start + 1, 'Incomplete range'
            return part
        except Exception:
            if attempt == 2:
                raise


if not ARCHIVE.exists() or ARCHIVE.stat().st_size != SIZE:
    count = (SIZE + CHUNK - 1) // CHUNK
    with ThreadPoolExecutor(max_workers=16) as executor:
        jobs = [executor.submit(download, index) for index in range(count)]
        for done, job in enumerate(as_completed(jobs), 1):
            job.result()
            if done % 8 == 0 or done == count:
                print(f'NSH download: {done}/{count} parts', flush=True)
    with ARCHIVE.open('wb') as output:
        for index in range(count):
            output.write((CACHE / f'{NAME}.{CHUNK}.{index:03d}.part').read_bytes())

actual = sha256(ARCHIVE.read_bytes()).hexdigest()
assert actual == expected, f'NSH checksum mismatch: {actual}'
CLI = INSTALL_ROOT / 'nsh' / 'bin' / ('nsh.exe' if PLATFORM == 'windows' else 'nsh')
PLATFORM_MARKER = INSTALL_ROOT / '.platform'
CURRENT_PLATFORM = f'{PLATFORM}-{MACHINE}'
installed = False
if CLI.is_file():
    try:
        version = subprocess.run([CLI, '--version'], check=True, capture_output=True, text=True, timeout=10).stdout.strip()
        installed = version.startswith(f'nsh {VERSION.removeprefix("v")}')
    except (OSError, subprocess.SubprocessError):
        pass
if installed:
    if PLATFORM_MARKER.exists() and PLATFORM_MARKER.read_text().strip() != CURRENT_PLATFORM:
        raise SystemExit(f'NSH {VERSION} is installed for another platform; close DeckWise and run setup:nsh again')
    PLATFORM_MARKER.write_text(CURRENT_PLATFORM + '\n')
if not installed:
    if NAME.endswith('.zip'):
        with zipfile.ZipFile(ARCHIVE) as archive:
            archive.extractall(INSTALL_ROOT)
    else:
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(INSTALL_ROOT, filter='data')
    PLATFORM_MARKER.write_text(CURRENT_PLATFORM + '\n')
for part in CACHE.glob(f'{NAME}.*.part'):
    part.unlink()
print('Verified NSH SHA256:', actual)
for binary in (INSTALL_ROOT / 'nsh').rglob('nsh'):
    if binary.is_file():
        print('NSH CLI:', binary)
if PLATFORM == 'windows':
    print('NSH CLI:', INSTALL_ROOT / 'nsh' / 'bin' / 'nsh.exe')
