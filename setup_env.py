"""Shared initialization after the platform bootstrap has located Python, Git and Node."""
import argparse
import getpass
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


def run(*args, cwd=ROOT, check=True):
    return subprocess.run(args, cwd=cwd, check=check)


def output(*args):
    result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ''


def prepare_frontend():
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if not npm:
        raise RuntimeError('未检测到 npm')
    # npm ls validates installed dependency ranges; different compatible versions are reused.
    installed = WEB / 'node_modules'
    if not installed.is_dir():
        print('按锁文件安装前端依赖…', flush=True)
        run(npm, 'ci', cwd=WEB)
    elif subprocess.run([npm, 'ls', '--all'], cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        print('补齐缺失或不兼容的前端依赖…', flush=True)
        run(npm, 'install', cwd=WEB)
    else:
        print('前端依赖已可用，跳过安装。', flush=True)
    print('构建前端…', flush=True)
    run(npm, 'run', 'build', cwd=WEB)


def prepare_helper():
    if sys.platform != 'darwin':
        print('Windows：跳过 macOS Swift 辅助程序；可通过“查看全部仓库”使用 Git 面板。')
        return
    source = ROOT / 'claude-session.swift'
    helper = ROOT / 'claude-session'
    if helper.is_file() and helper.stat().st_mtime >= source.stat().st_mtime:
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


def prepare_git(interactive):
    for key, label in (('user.name', 'Git 提交人名称'), ('user.email', 'Git 提交人邮箱')):
        if output('git', 'config', '--get', key):
            print(f'{label}已配置。')
            continue
        value = input(f'{label}未配置，输入新值（回车跳过）：').strip() if interactive else ''
        if value:
            run('git', 'config', '--global', key, value)
        else:
            print(f'待配置：{label}，可在 Git Panel 中设置。')
    print('远端认证按仓库使用现有 SSH/HTTPS 凭据；请按需配置 Git Credential Manager 或 SSH Key。')


def prepare_ai(interactive):
    config = server.ai_config()
    if server.AI_CONFIG.exists():
        print('检测到已保存的 AI API 配置，保留现有设置。')
        return
    print('AI 默认使用 Groq GPT-OSS-120B，申请 Key：https://console.groq.com/keys')
    if interactive:
        key = getpass.getpass('输入 Groq API Key（回车跳过，也可在页面配置）：').strip()
        if key:
            config['api_key'] = key
            server.save_ai_config(server.validate_ai_config(config))
            print('AI 配置已保存。')
            return
    print('AI Key 可稍后在页面顶部“API 配置”中填写。')


def listening_pids(port):
    if os.name == 'nt':
        command = (
            f"Get-NetTCPConnection -State Listen -LocalPort {port} "
            "-ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique"
        )
        result = subprocess.run(
            ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command],
            capture_output=True, text=True
        )
        if result.returncode != 0 and result.stderr.strip():
            raise RuntimeError(f'无法检测端口 {port}：{result.stderr.strip()}')
    else:
        result = subprocess.run(
            ['lsof', '-nP', '-t', f'-iTCP:{port}', '-sTCP:LISTEN'],
            capture_output=True, text=True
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
        result = subprocess.run(['taskkill', '/PID', str(pid), '/F'], capture_output=True, text=True)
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
        if pids and not pids.intersection(previous_pids):
            try:
                request = urllib.request.Request(
                    f'http://127.0.0.1:{port}/api',
                    data=b'{"op":"version"}',
                    headers={'Content-Type': 'application/json', 'X-Local-Git-Panel': '1'}
                )
                with urllib.request.urlopen(request, timeout=1) as response:
                    if response.status == 200:
                        print(f'Git Panel 已启动：http://127.0.0.1:{port}/', flush=True)
                        return
            except OSError:
                pass
        time.sleep(0.25)
    raise RuntimeError(f'服务未能在端口 {port} 完成启动验证。')


def start_service(port=4368):
    previous = listening_pids(port)
    service = managed_service(port)
    if service:
        # KeepAlive agents otherwise respawn immediately after kill, racing our new process.
        print(f'检测到已托管的 Git Panel（PID {", ".join(map(str, sorted(previous)))}），正在重新启动。', flush=True)
        run('launchctl', 'kickstart', '-k', service)
        wait_for_service(port, previous)
        return
    release_port(port)
    process = subprocess.Popen([sys.executable, str(ROOT / 'server.py'), '--port', str(port)], cwd=ROOT)
    try:
        wait_for_service(port, previous, process)
        process.wait()
        if process.returncode:
            raise RuntimeError(f'服务已退出（退出码 {process.returncode}）')
    except (KeyboardInterrupt, RuntimeError):
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
        raise


def main():
    parser = argparse.ArgumentParser(description='初始化 Git Panel 环境')
    parser.add_argument('--start', action='store_true', help='初始化后启动服务')
    parser.add_argument('--non-interactive', action='store_true', help='跳过首次配置提问')
    args = parser.parse_args()
    interactive = sys.stdin.isatty() and not args.non_interactive
    print('Python:', sys.version.split()[0])
    print(output('git', '--version'))
    prepare_node()
    print('Node.js:', output('node', '--version'))
    prepare_helper()
    prepare_frontend()
    prepare_git(interactive)
    prepare_ai(interactive)
    print('环境初始化完成。启动服务后访问 http://127.0.0.1:4368/')
    if args.start:
        start_service()
    else:
        print(f'启动命令："{sys.executable}" server.py')


if __name__ == '__main__':
    try:
        main()
    except (OSError, subprocess.CalledProcessError, RuntimeError, ValueError) as exc:
        print(f'初始化失败：{exc}', file=sys.stderr)
        sys.exit(1)
