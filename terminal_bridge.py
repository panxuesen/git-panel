"""Keep terminal sessions in a local worker across web backend restarts."""
import atexit
import hmac
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import queue
import secrets
import subprocess
import sys
import threading
import time

import terminal_sessions


WORKER_ENV = 'GIT_PANEL_TERMINAL_WORKER'
WORKER_LEASE = 120
WORKER_FILES = (Path(__file__), Path(terminal_sessions.__file__))


def worker_version():
    versions = []
    for path in WORKER_FILES:
        try:
            versions.append(path.stat().st_mtime_ns)
        except OSError:
            return None
    return versions


class WorkerUnavailable(ConnectionError):
    pass


class TerminalWorker:
    def __init__(self, endpoint=None):
        self.endpoint = endpoint
        self.lock = threading.Lock()
        self.heartbeat_running = False
        self.process = None
        if endpoint:
            self.start_heartbeat()

    def request(self, endpoint, data):
        connection = http.client.HTTPConnection('127.0.0.1', endpoint['port'], timeout=10)
        try:
            connection.request('POST', '/', json.dumps(data), {
                'Content-Type': 'application/json', 'Authorization': 'Bearer ' + endpoint['token'],
            })
            response = connection.getresponse()
            if response.status in (403, 503):
                raise WorkerUnavailable('终端服务已停止或正在更新')
            result = json.load(response)
            if response.status != 200:
                raise ValueError(result.get('error', '终端服务请求失败'))
            return result['data']
        finally:
            connection.close()

    def start_heartbeat(self):
        if not self.heartbeat_running:
            self.heartbeat_running = True
            threading.Thread(target=self.heartbeat, daemon=True).start()

    def heartbeat(self):
        while True:
            time.sleep(3)
            with self.lock:
                endpoint = self.endpoint
            if endpoint:
                try:
                    self.request(endpoint, {'op': 'worker_ping'})
                except (ConnectionRefusedError, WorkerUnavailable):
                    self.forget(endpoint)
                except (OSError, ValueError, http.client.HTTPException):
                    pass

    def forget(self, endpoint):
        with self.lock:
            if self.endpoint is endpoint:
                self.endpoint = None
                process, self.process = self.process, None
            else:
                return
        if process:
            threading.Thread(target=process.wait, daemon=True).start()
        elif os.name != 'nt' and isinstance(endpoint.get('pid'), int):
            # The worker is still our child after execve, although the old Popen
            # object was replaced with the web backend's Python interpreter.
            def reap():
                try:
                    os.waitpid(endpoint['pid'], 0)
                except OSError:
                    pass
            threading.Thread(target=reap, daemon=True).start()

    def start(self):
        # The authentication token is sent through a private pipe, not process arguments
        # or the environment inherited by shells launched inside the worker.
        token = secrets.token_hex(32)
        process = subprocess.Popen([sys.executable, '-u', str(Path(__file__).resolve()), '--worker'],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            process.stdin.write((token + '\n').encode())
            process.stdin.close()
            ready = queue.Queue()
            threading.Thread(target=lambda: ready.put(process.stdout.readline()), daemon=True).start()
            port = int(ready.get(timeout=10))
            process.stdout.close()
            if not 0 < port < 65536:
                raise ValueError('无效的终端服务端口')
        except (OSError, ValueError, queue.Empty) as exc:
            process.terminate()
            process.wait()
            process.stdout.close()
            raise ValueError('无法启动终端服务') from exc
        self.process = process
        self.endpoint = {'port': port, 'token': token, 'pid': process.pid}
        self.start_heartbeat()
        return self.endpoint

    def action(self, data, repos):
        op = data['op']
        owner = data.get('owner')
        if not isinstance(owner, str) or not terminal_sessions.OWNER_PATTERN.fullmatch(owner):
            raise ValueError('无效的终端会话标识')
        if op == 'terminal_open' and (not isinstance(data.get('repo'), str) or data['repo'] not in repos):
            raise ValueError('请先选择仓库')
        for attempt in range(2):
            with self.lock:
                endpoint = self.endpoint
                if not endpoint:
                    if op == 'terminal_poll':
                        return []
                    if op != 'terminal_open':
                        raise ValueError('终端会话已关闭')
                    endpoint = self.start()
            try:
                return self.request(endpoint, data)
            except (ConnectionRefusedError, WorkerUnavailable):
                # A refused connection or an explicit rejection never executed the request.
                self.forget(endpoint)
                if attempt:
                    raise
            except (OSError, http.client.HTTPException) as exc:
                # The worker may have executed the request already. Do not replay input.
                raise ValueError('终端连接中断，正在重连…') from exc

    def restart_environment(self):
        with self.lock:
            environment = os.environ.copy()
            if self.endpoint:
                environment[WORKER_ENV] = json.dumps(self.endpoint)
            return environment

    def close(self):
        with self.lock:
            endpoint = self.endpoint
            self.endpoint = None
        if endpoint:
            try:
                self.request(endpoint, {'op': 'worker_stop'})
            except (OSError, ValueError, http.client.HTTPException):
                pass


def serve_worker():
    token = sys.stdin.readline().strip()
    if len(token) != 64:
        return
    version = worker_version()
    last_contact = time.monotonic()
    stopping = threading.Event()
    activity_lock = threading.Lock()
    active_requests = 0

    class WorkerServer(ThreadingHTTPServer):
        def process_request(self, request, client_address):
            nonlocal active_requests
            request.settimeout(10)
            with activity_lock:
                active_requests += 1
            try:
                super().process_request(request, client_address)
            except BaseException:
                with activity_lock:
                    active_requests -= 1
                raise

        def process_request_thread(self, request, client_address):
            nonlocal active_requests
            try:
                super().process_request_thread(request, client_address)
            finally:
                with activity_lock:
                    active_requests -= 1

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            if self.path != '/' or not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + token):
                self.send_error(403)
                return
            nonlocal last_contact
            if stopping.is_set():
                self.send_error(503)
                return
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 200_000:
                    raise ValueError('无效的终端请求大小')
                data = json.loads(self.rfile.read(size))
                last_contact = time.monotonic()
                if data['op'] == 'worker_ping':
                    result = True
                elif data['op'] == 'worker_stop':
                    stopping.set()
                    result = True
                else:
                    repo = data.get('repo')
                    # The public web API validates terminal_open against the discovered repository set.
                    result = terminal_sessions.terminal_action(data, {repo} if isinstance(repo, str) else set())
                status, value = 200, {'data': result}
            except (ValueError, KeyError, OSError) as exc:
                status, value = 400, {'error': str(exc)}
            body = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with WorkerServer(('127.0.0.1', 0), Handler) as server:
        print(server.server_port, flush=True)
        server.timeout = .5
        while True:
            server.handle_request()
            with activity_lock:
                if active_requests:
                    continue
                current_version = worker_version()
                expired = time.monotonic() - last_contact >= WORKER_LEASE
                if (stopping.is_set() or expired or
                        (current_version is not None and current_version != version and terminal_sessions.prepare_reload())):
                    stopping.set()
                    break
    terminal_sessions.close_all()


if __name__ == '__main__':
    serve_worker()
else:
    worker = TerminalWorker(json.loads(os.environ.pop(WORKER_ENV, 'null')))
    atexit.register(worker.close)
