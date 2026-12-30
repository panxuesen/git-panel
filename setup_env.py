"""Shared initialization after the platform bootstrap has located Python, Git and Node."""
import argparse
from contextlib import contextmanager
import http.client
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import time
import urllib.request
import subprocess
import sys

import server
from setup_node import prepare_node

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'


def report_progress(step, label, status, progress, detail=''):
    """Emit one machine-readable startup update while keeping normal logs readable."""
    payload = {'id': step, 'label': label, 'status': status, 'progress': progress, 'detail': detail}
    print('GIT_PANEL_PROGRESS ' + json.dumps(payload, ensure_ascii=False), flush=True)


def run(*args, cwd=ROOT, check=True):
    return subprocess.run(args, cwd=cwd, check=check)


def output(*args):
    result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, errors='replace')
    return result.stdout.strip() if result.returncode == 0 else ''


def prepare_frontend():
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if not npm:
        raise RuntimeError('未检测到 npm')
    # node_modules is presented as one dependency installation step. npm does not
    # provide stable per-package percentages across platforms, so intermediate
    # activity keeps this single progress bar moving until validation completes.
    installed = WEB / 'node_modules'
    report_progress('dependencies', '前端依赖（node_modules）', 'running', 10, '正在检查依赖')
    if not installed.is_dir():
        report_progress('dependencies', '前端依赖（node_modules）', 'running', 25, '按锁文件安装')
        print('按锁文件安装前端依赖…', flush=True)
        run(npm, 'ci', '--include=dev', '--include=optional', '--no-audit', '--progress=false', cwd=WEB)
    elif subprocess.run([npm, 'ls', '--all', '--include=dev'], cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        report_progress('dependencies', '前端依赖（node_modules）', 'running', 35, '补齐缺失或不兼容依赖')
        print('补齐缺失或不兼容的前端依赖…', flush=True)
        run(npm, 'install', '--include=dev', '--include=optional', '--no-audit', '--progress=false', cwd=WEB)
    else:
        print('前端依赖已可用，跳过安装。', flush=True)
    report_progress('dependencies', '前端依赖（node_modules）', 'running', 80, '验证原生模块')
    native = subprocess.run(['node', '--input-type=module', '-e',
                             "await import('rolldown'); await import('lightningcss')"],
                            cwd=WEB, capture_output=True, text=True, errors='replace')
    if native.returncode:
        report_progress('dependencies', '前端依赖（node_modules）', 'running', 45, '修复原生模块')
        print('前端原生模块与当前系统或 Node.js 不兼容，按锁文件修复依赖…', flush=True)
        run(npm, 'ci', '--include=dev', '--include=optional', '--no-audit', '--progress=false', cwd=WEB)
    report_progress('dependencies', '前端依赖（node_modules）', 'done', 100, '依赖可用')
    report_progress('frontend', '前端页面', 'running', 15, '正在构建')
    print('构建前端…', flush=True)
    run(npm, 'run', 'build', cwd=WEB)
    report_progress('frontend', '前端页面', 'done', 100, '构建完成')


def prepare_helper():
    if sys.platform != 'darwin':
        report_progress('helper', '系统辅助程序', 'skipped', 100, 'Windows 无需安装')
        print('Windows：跳过 macOS Swift 辅助程序；可通过“查看全部仓库”使用 Git 面板。')
        return
    report_progress('helper', '系统辅助程序', 'running', 20, '正在检测')
    source = ROOT / 'claude-session.swift'
    helper = ROOT / 'claude-session'
    packaged = os.environ.get('GIT_PANEL_PACKAGED') == '1'
    if helper.is_file() and (packaged or helper.stat().st_mtime >= source.stat().st_mtime):
        try:
            if subprocess.run([str(helper), '--foreground-agent'], stdout=subprocess.DEVNULL, check=False).returncode == 0:
                print('Swift 辅助程序已可用，跳过编译。')
            else:
                run('swiftc', '-O', str(source), '-o', str(helper))
        except OSError:
            run('swiftc', '-O', str(source), '-o', str(helper))
    else:
        print('编译 macOS 辅助程序…')
        run('swiftc', '-O', str(source), '-o', str(helper))
    if output(str(helper)) == 'permission':
        print('待授权：系统设置 → 隐私与安全性 → 辅助功能，允许实际运行 Git Panel 的程序访问。')
    report_progress('helper', '系统辅助程序', 'done', 100, '可用')


def prepare_git():
    for key, label in (('user.name', 'Git 提交人名称'), ('user.email', 'Git 提交人邮箱')):
        if output('git', 'config', '--get', key):
            print(f'{label}已配置。')
            continue
        print(f'待配置：{label}，可在 Git Panel 中设置。')
    print('远端认证按仓库使用现有 SSH/HTTPS 凭据；请按需配置 Git Credential Manager 或 SSH Key。')


def prepare_ai():
    if server.AI_CONFIG.exists():
        print('检测到已保存的 AI API 配置，保留现有设置。')
        return
    print('AI 默认跟随当前 Agent；也可配置自定义 API（Groq 申请 Key：https://console.groq.com/keys）')
    print('AI Key 可稍后在页面顶部“API 配置”中填写。')


def listening_pids(port):
    if os.name == 'nt':
        command = (
            "$ErrorActionPreference='Stop'; Get-NetTCPConnection -State Listen | "
            f"Where-Object LocalPort -eq {port} | Select-Object -ExpandProperty OwningProcess -Unique"
        )
        result = subprocess.run(
            ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command],
            capture_output=True, text=True, errors='replace'
        )
        if result.returncode != 0:
            # netstat works on Windows editions where Get-NetTCPConnection is unavailable.
            result = subprocess.run(['netstat', '-ano', '-p', 'TCP'], capture_output=True, text=True, errors='replace')
            if result.returncode:
                raise RuntimeError(f'无法检测端口 {port}：{result.stderr.strip()}')
            pids = set()
            for line in result.stdout.splitlines():
                fields = line.split()
                if (len(fields) == 5 and fields[0].upper() == 'TCP'
                        and fields[1].endswith(f':{port}') and fields[2].endswith(':0')
                        and fields[-1].isdigit()):
                    pids.add(int(fields[-1]))
            return pids
    else:
        result = subprocess.run(
            ['lsof', '-nP', '-t', f'-iTCP:{port}', '-sTCP:LISTEN'],
            capture_output=True, text=True, errors='replace'
        )
        if result.returncode not in (0, 1) or result.stderr.strip():
            raise RuntimeError(f'无法检测端口 {port}：{result.stderr.strip()}')
    return {int(line.strip()) for line in result.stdout.splitlines() if line.strip().isdigit()}


def stop_listener(pid, force=False):
    if pid <= 1 or pid == os.getpid():
        raise RuntimeError(f'无法关闭占用端口的系统进程 PID {pid}')
    print(f'关闭占用端口的进程 PID {pid}' + ('（强制）' if force else ''), flush=True)
    if os.name == 'nt':
        # Windows has no reliable SIGTERM equivalent for arbitrary TCP listeners.
        result = subprocess.run(['taskkill', '/PID', str(pid), '/F'], capture_output=True, text=True, errors='replace')
        if result.returncode and 'not found' not in result.stdout.lower():
            # The process may already be exiting; verify the listening port below.
            print(result.stderr.strip() or result.stdout.strip(), flush=True)
    else:
        try:
            os.kill(pid, signal.SIGKILL if force else signal.SIGTERM)
        except ProcessLookupError:
            pass


def port_open(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex(('127.0.0.1', port)) == 0


def release_port(port):
    for force in (False, True):
        pids = listening_pids(port)
        if not pids and not port_open(port):
            return
        if not pids:
            raise RuntimeError(f'端口 {port} 已占用但无法识别进程，请检查权限。')
        for pid in pids:
            if pid in listening_pids(port):
                stop_listener(pid, force=force)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if not listening_pids(port) and not port_open(port):
                print(f'端口 {port} 已释放。', flush=True)
                return
            time.sleep(0.25)
    raise RuntimeError(f'端口 {port} 仍被占用，无法启动服务。请检查进程权限或自动重启服务。')


def managed_service(port):
    """Recognize this checkout's already-running macOS LaunchAgent."""
    if sys.platform != 'darwin':
        return None
    label = f'gui/{os.getuid()}/com.git-panel.server'
    info = output('launchctl', 'print', label)
    if str(ROOT / 'server.py') not in info:
        return None
    for line in info.splitlines():
        field, separator, value = line.strip().partition(' = ')
        if separator and field == 'pid' and value.isdigit() and int(value) in listening_pids(port):
            return label
    return None


def wait_for_service(port, previous_pids=(), process=None):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if process is not None and process.poll() is not None:
            raise RuntimeError(f'服务启动失败（退出码 {process.returncode}）')
        pids = listening_pids(port)
        if pids and not pids.intersection(previous_pids) and (process is None or process.pid in pids):
            try:
                request = urllib.request.Request(
                    f'http://127.0.0.1:{port}/api',
                    data=b'{"op":"version"}',
                    headers={'Content-Type': 'application/json', 'X-Local-Git-Panel': '1'}
                )
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(request, timeout=1) as response:
                    result = json.load(response)
                    if response.status == 200 and isinstance(result.get('data'), dict) and 'boot' in result['data']:
                        print(f'Git Panel 已启动：http://127.0.0.1:{port}/', flush=True)
                        return
            except (OSError, ValueError, AttributeError, http.client.HTTPException):
                pass
        time.sleep(0.25)
    raise RuntimeError(f'服务未能在端口 {port} 完成启动验证。')


@contextmanager
def initialization_lock():
    # Do not run two dependency installs or compete for port 4368 at the same time.
    path = Path.home() / '.config' / 'git-panel' / 'setup.lock'
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a+b') as handle:
        if handle.tell() == 0:
            handle.write(b'0')
            handle.flush()
        deadline = time.monotonic() + 300
        notified = False
        while True:
            handle.seek(0)
            try:
                if os.name == 'nt':
                    import msvcrt
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if not notified:
                    print('另一个初始化程序正在运行，等待完成…', flush=True)
                    notified = True
                if time.monotonic() >= deadline:
                    raise RuntimeError('等待其他初始化程序超时')
                time.sleep(0.5)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == 'nt':
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def stop_process(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def start_service(port=4368):
    previous = listening_pids(port)
    service = managed_service(port)
    if service:
        print(f'检测到已托管的 Git Panel（PID {", ".join(map(str, sorted(previous)))}），正在重新启动。', flush=True)
        run('launchctl', 'kickstart', '-k', service)
        wait_for_service(port, previous)
        return None
    release_port(port)
    process = subprocess.Popen([sys.executable, str(ROOT / 'server.py'), '--port', str(port)], cwd=ROOT)
    try:
        wait_for_service(port, previous, process)
    except (KeyboardInterrupt, RuntimeError):
        stop_process(process)
        raise
    return process


def desktop_service_ready(port):
    try:
        request = urllib.request.Request(
            f'http://127.0.0.1:{port}/api', data=b'{"op":"version"}',
            headers={'Content-Type': 'application/json', 'X-Local-Git-Panel': '1'},
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=1) as response:
            data = json.load(response).get('data')
            if response.status != 200 or not isinstance(data, dict) or 'boot' not in data or 'page' not in data:
                return False
        with opener.open(f'http://127.0.0.1:{port}/', timeout=1) as response:
            return response.status == 200 and 'Git 工作台'.encode('utf-8') in response.read(65536)
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False


def desktop_frontend_ready():
    index = WEB / 'dist' / 'index.html'
    if not index.is_file():
        return False
    import re
    assets = re.findall(r'(?:src|href)="((?:\./|/)?assets/[^"]+)"', index.read_text(encoding='utf-8'))
    return bool(assets) and all((WEB / 'dist' / asset.lstrip('/')).is_file() for asset in assets)


def start_desktop_service():
    # The desktop shell may coexist with a LaunchAgent or a server opened by Claude/Codex.
    # Reuse a working Git Panel and never terminate an unrelated port owner.
    port_file = ROOT / '.desktop-port'
    try:
        previous_port = int(port_file.read_text().strip())
    except (OSError, ValueError):
        previous_port = 4368
    if not 1024 <= previous_port <= 65535:
        previous_port = 4368
    ports = list(dict.fromkeys([4368, previous_port]))
    for port in ports:
        if desktop_service_ready(port):
            print(f'发现已运行的 Git Panel，复用服务：{port}', flush=True)
            break
    else:
        port = next((candidate for candidate in ports if not port_open(candidate)), None)
        if port is None:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
                listener.bind(('127.0.0.1', 0))
                port = listener.getsockname()[1]
            print(f'默认端口已被其他程序占用，使用可用端口 {port}。', flush=True)

        logs = ROOT / 'logs'
        logs.mkdir(parents=True, exist_ok=True)
        options = {'creationflags': subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == 'nt' else {'start_new_session': True}
        with (logs / 'desktop-server.log').open('ab') as log:
            process = subprocess.Popen(
                [sys.executable, '-u', str(ROOT / 'server.py'), '--port', str(port), '--desktop'],
                cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **options,
            )
        try:
            wait_for_service(port, process=process)
        except (KeyboardInterrupt, RuntimeError):
            stop_process(process)
            raise
    port_file.write_text(str(port))
    report_progress('service', '本地服务', 'done', 100, f'运行于 127.0.0.1:{port}')
    print(f'GIT_PANEL_READY http://127.0.0.1:{port}/', flush=True)


def main():
    parser = argparse.ArgumentParser(description='初始化 Git Panel 环境')
    parser.add_argument('--start', action='store_true', help='初始化后启动服务')
    parser.add_argument('--desktop', action='store_true', help='为桌面应用初始化并启动服务')
    parser.add_argument('--non-interactive', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    process = None
    with initialization_lock():
        report_progress('git', 'Git 2.38+', 'done', 100, output('git', '--version'))
        report_progress('python', 'Python 3.9+', 'done', 100, sys.version.split()[0])
        print('Python:', sys.version.split()[0])
        print(output('git', '--version'))
        prebuilt = args.desktop and os.environ.get('GIT_PANEL_PACKAGED') == '1' and desktop_frontend_ready()
        if prebuilt:
            report_progress('node', 'Node.js / npm', 'skipped', 100, '发行版无需安装')
            report_progress('dependencies', '前端依赖（node_modules）', 'skipped', 100, '发行版已内置页面')
            report_progress('frontend', '前端页面', 'done', 100, '已内置')
            print('桌面应用已包含构建好的页面，跳过开发依赖安装。', flush=True)
        else:
            report_progress('node', 'Node.js / npm', 'running', 15, '正在检测兼容版本')
            prepare_node()
            report_progress('node', 'Node.js / npm', 'done', 100, output('node', '--version'))
            print('Node.js:', output('node', '--version'))
        prepare_helper()
        if os.name == 'nt':
            try:
                import winpty
            except ImportError:
                print('正在安装 Windows 终端支持（pywinpty）…', flush=True)
                result = run(sys.executable, '-m', 'pip', 'install', 'pywinpty', check=False)
                if result.returncode:
                    print('Windows 终端依赖未能安装，Git 工作台的其他功能仍可使用。', flush=True)
        if not prebuilt:
            prepare_frontend()
        prepare_git()
        prepare_ai()
        print('环境初始化完成。启动服务后访问 http://127.0.0.1:4368/')
        if args.desktop:
            report_progress('service', '本地服务', 'running', 20, '正在启动')
            start_desktop_service()
        elif args.start:
            process = start_service()
        else:
            print(f'启动命令："{sys.executable}" server.py')
    if process:
        try:
            process.wait()
            if process.returncode:
                raise RuntimeError(f'服务已退出（退出码 {process.returncode}）')
        except KeyboardInterrupt:
            stop_process(process)


if __name__ == '__main__':
    try:
        main()
    except (OSError, subprocess.CalledProcessError, RuntimeError, ValueError) as exc:
        print(f'初始化失败：{exc}', file=sys.stderr)
        sys.exit(1)
