"""Select an existing compatible Node.js runtime or cache an official distribution."""
import hashlib
import http.client
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
import urllib.request
import zipfile

NODE_DIST = 'https://nodejs.org/dist'
NODE_CACHE = Path.home() / '.config' / 'git-panel' / 'node'
WINDOWS = os.name == 'nt'
NODE_EXE = 'node.exe' if WINDOWS else 'node'
NPM_EXE = 'npm.cmd' if WINDOWS else 'npm'


def compatible(version):
    try:
        major, minor, *_ = map(int, version.lstrip('v').split('.'))
    except ValueError:
        return False
    # Vite and Rolldown currently require ^20.19.0 or >=22.12.0.
    return (major == 20 and minor >= 19) or (major == 22 and minor >= 12) or major > 22


def candidate_dirs():
    home = Path.home()
    yield from (Path(entry) for entry in os.environ.get('PATH', '').split(os.pathsep) if entry)
    patterns = [
        (NODE_CACHE, 'node-*'),
        (NODE_CACHE, 'node-*/bin'),
        (Path(os.environ.get('NVM_DIR', str(home / '.nvm'))), 'versions/node/*/bin'),
        (home / '.volta', 'tools/image/node/*/bin'),
        (home / '.local/share/fnm', 'node-versions/*/installation/bin'),
        (home / 'Library/Application Support/fnm', 'node-versions/*/installation/bin'),
        (home / '.local/share/mise', 'installs/node/*/bin'),
        (home / '.asdf', 'installs/nodejs/*/bin'),
        (Path('/opt/homebrew/opt'), 'node*/bin'),
        (Path('/usr/local/opt'), 'node*/bin'),
    ]
    for key, pattern in (
        ('NVM_HOME', 'v*'), ('FNM_DIR', 'node-versions/*/installation'),
        ('VOLTA_HOME', 'tools/image/node/*'), ('MISE_DATA_DIR', 'installs/node/*/bin'),
    ):
        if os.environ.get(key):
            patterns.append((Path(os.environ[key]), pattern))
    if WINDOWS:
        for key, relative in (
            ('APPDATA', 'nvm/v*'), ('APPDATA', 'fnm/node-versions/*/installation'),
            ('LOCALAPPDATA', 'fnm/node-versions/*/installation'),
            ('LOCALAPPDATA', 'Volta/tools/image/node/*'),
            ('ProgramFiles', 'nodejs'), ('ProgramFiles(x86)', 'nodejs'),
        ):
            if os.environ.get(key):
                patterns.append((Path(os.environ[key]), relative))
        if os.environ.get('NVM_SYMLINK'):
            yield Path(os.environ['NVM_SYMLINK'])
    for base, pattern in patterns:
        yield from sorted(base.glob(pattern), reverse=True)


def probe(directory):
    """Test the actual executable and npm together under the candidate PATH."""
    directory = directory.resolve()
    node = directory / NODE_EXE
    if not node.is_file():
        return None
    env = {**os.environ, 'PATH': str(directory) + os.pathsep + os.environ.get('PATH', '')}
    try:
        version = subprocess.run([str(node), '--version'], env=env, capture_output=True,
                                 text=True, timeout=10, check=True).stdout.strip()
        if not compatible(version):
            return None
        npm = shutil.which(NPM_EXE, path=env['PATH'])
        if not npm:
            return None
        subprocess.run([npm, '--version'], env=env, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=15, check=True)
    except (OSError, subprocess.SubprocessError):
        return None
    return version


def distribution_platform():
    machine = platform.machine().lower()
    architecture = {'x86_64': 'x64', 'amd64': 'x64', 'arm64': 'arm64', 'aarch64': 'arm64',
                    'x86': 'x86', 'i386': 'x86', 'i686': 'x86'}.get(machine)
    system = 'win' if WINDOWS else 'darwin' if sys.platform == 'darwin' else None
    if not architecture or not system:
        raise RuntimeError(f'没有适用的 Node.js 官方发行包：{platform.system()} {machine}')
    return f'{system}-{architecture}'


def fetch(url, destination=None):
    error = None
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': 'git-panel/1.0', 'Accept-Encoding': 'identity'})
            with urllib.request.urlopen(request, timeout=60) as response:
                if destination is None:
                    return response.read()
                digest = hashlib.sha256()
                expected_size = int(response.headers.get('Content-Length') or 0)
                received = 0
                last_progress = -1
                with destination.open('wb') as stream:
                    for chunk in iter(lambda: response.read(1024 * 1024), b''):
                        stream.write(chunk)
                        digest.update(chunk)
                        received += len(chunk)
                        if expected_size:
                            progress = min(90, 20 + int(received / expected_size * 70))
                            if progress >= last_progress + 2:
                                payload = {'id': 'node', 'label': 'Node.js / npm', 'status': 'running',
                                           'progress': progress, 'detail': f'下载 {received * 100 // expected_size}%'}
                                print('GIT_PANEL_PROGRESS ' + __import__('json').dumps(payload, ensure_ascii=False), flush=True)
                                last_progress = progress
                if expected_size and destination.stat().st_size != expected_size:
                    raise RuntimeError('下载文件不完整')
                return digest.hexdigest()
        except (OSError, http.client.HTTPException, RuntimeError) as exc:
            error = exc
            if attempt < 2:
                print('Node.js 下载中断，正在重试…', flush=True)
                time.sleep(attempt + 1)
    raise RuntimeError(f'无法下载 Node.js：{error}') from error


def download_node():
    target = distribution_platform()
    # Node 22 LTS fits the lockfile's Vite requirement; select its latest patch
    # from the official checksum manifest without relying on a fixed version.
    base = f'{NODE_DIST}/latest-v22.x'
    suffix = f'-{target}' + ('.zip' if WINDOWS else '.tar.gz')
    sums = fetch(f'{base}/SHASUMS256.txt').decode('ascii').splitlines()
    entries = [line.split() for line in sums]
    match = next((entry for entry in entries if len(entry) == 2
                  and entry[1].startswith('node-v22.') and entry[1].endswith(suffix)), None)
    if match is None:
        raise RuntimeError(f'未找到适用于 {target} 的 Node.js 22 LTS 发行包')
    expected, archive = match
    name = archive[:-4] if WINDOWS else archive[:-7]
    version = name.removeprefix('node-').removesuffix(f'-{target}')
    if not compatible(version):
        raise RuntimeError(f'Node.js 版本不符合要求：{version}')
    # Pin the version URL so a concurrent release cannot change the archive.
    base = f'{NODE_DIST}/{version}'
    NODE_CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='download-', dir=NODE_CACHE) as temp:
        folder = Path(temp)
        package = folder / archive
        print(f'正在下载 Node.js {version}（{target}），仅供 Git Panel 使用…', flush=True)
        if fetch(f'{base}/{archive}', package) != expected:
            raise RuntimeError('Node.js 下载校验失败，请重试')
        # The archive comes from the official release and is verified before extraction.
        if WINDOWS:
            with zipfile.ZipFile(package) as zipped:
                zipped.extractall(folder)
        else:
            with tarfile.open(package, 'r:gz') as tar:
                if sys.version_info >= (3, 12):
                    tar.extractall(folder, filter='data')
                else:
                    tar.extractall(folder)
        extracted = folder / name
        bin_dir = extracted if WINDOWS else extracted / 'bin'
        if not probe(bin_dir):
            raise RuntimeError('下载的 Node.js 或 npm 无法运行')
        destination = NODE_CACHE / name
        if destination.exists():
            # Another setup may have completed the same download in parallel.
            existing_bin = destination if WINDOWS else destination / 'bin'
            if probe(existing_bin):
                return existing_bin
            # Keep a broken cache untouched while making the verified runtime usable.
            destination = NODE_CACHE / (name + '-repair-' + uuid.uuid4().hex[:8])
        try:
            extracted.rename(destination)
        except FileExistsError:
            existing_bin = destination if WINDOWS else destination / 'bin'
            if probe(existing_bin):
                return existing_bin
            raise
        return destination if WINDOWS else destination / 'bin'


def prepare_node():
    seen = set()
    for candidate in candidate_dirs():
        directory = candidate.resolve()
        if directory in seen:
            continue
        seen.add(directory)
        version = probe(directory)
        if version:
            os.environ['PATH'] = str(directory) + os.pathsep + os.environ.get('PATH', '')
            print(f'使用已有 Node.js {version}：{directory}', flush=True)
            return
    directory = download_node()
    version = probe(directory)
    if not version:
        raise RuntimeError('Node.js 初始化失败')
    os.environ['PATH'] = str(directory) + os.pathsep + os.environ.get('PATH', '')
    print(f'已准备 Node.js {version}：{directory}', flush=True)
