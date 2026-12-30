"""Local, repository-bound interactive terminal sessions."""
import atexit
import codecs
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import threading
import uuid


MAX_OUTPUT = 1_000_000
MAX_SESSIONS = 24
OWNER_PATTERN = re.compile(r'[a-f0-9]{32}')


class UnixTerminal:
    def __init__(self, cwd, rows, cols):
        import fcntl
        import pty
        import struct
        import termios
        self.master, slave = pty.openpty()
        try:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
            import pwd
            shell = os.environ.get('SHELL') or pwd.getpwuid(os.getuid()).pw_shell or '/bin/sh'
            if not Path(shell).is_file():
                shell = '/bin/sh'
            # Attach the slave as the controlling terminal inside a new session.
            # Doing this in the child avoids preexec_fn in the threaded HTTP server.
            helper = ('import fcntl, os, sys, termios; '
                      'fcntl.ioctl(0, termios.TIOCSCTTY, 0); '
                      'os.execv(sys.argv[1], [sys.argv[1], "-il"])')
            self.process = subprocess.Popen(
                [sys.executable, '-c', helper, shell], cwd=cwd,
                stdin=slave, stdout=slave, stderr=slave, start_new_session=True,
                env={**os.environ, 'TERM': 'xterm-256color', 'COLORTERM': 'truecolor'},
            )
        except BaseException:
            os.close(self.master)
            raise
        finally:
            os.close(slave)
        self.decoder = codecs.getincrementaldecoder('utf-8')('replace')

    def read(self):
        try:
            data = os.read(self.master, 65536)
        except OSError:
            data = b''
        return self.decoder.decode(data, final=not data), bool(data)

    def write(self, text):
        data = memoryview(text.encode('utf-8'))
        while data:
            data = data[os.write(self.master, data):]

    def resize(self, rows, cols):
        import fcntl
        import struct
        import termios
        fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

    def exit_code(self):
        return self.process.poll()

    def close(self):
        if self.exit_code() is None:
            try:
                foreground = os.tcgetpgrp(self.master)
                if foreground > 0 and foreground != self.process.pid:
                    os.killpg(foreground, signal.SIGHUP)
            except OSError:
                pass
            try:
                os.killpg(self.process.pid, signal.SIGHUP)
            except OSError:
                pass
        try:
            os.close(self.master)
        except OSError:
            pass
        try:
            self.process.wait(timeout=1)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()


class WindowsTerminal:
    def __init__(self, cwd, rows, cols):
        try:
            from winpty import PtyProcess
        except ImportError as exc:
            raise ValueError('Windows 终端依赖未安装，请重新运行项目初始化脚本（pywinpty）') from exc
        shell = shutil.which('pwsh.exe') or shutil.which('powershell.exe') or os.environ.get('COMSPEC', 'cmd.exe')
        self.process = PtyProcess.spawn([shell], cwd=str(cwd), dimensions=(rows, cols),
                                        env={**os.environ, 'TERM': 'xterm-256color'})

    def read(self):
        try:
            data = self.process.read(65536)
            return data, bool(data) or self.process.isalive()
        except (EOFError, OSError):
            return '', False

    def write(self, text):
        self.process.write(text)

    def resize(self, rows, cols):
        self.process.setwinsize(rows, cols)

    def exit_code(self):
        return None if self.process.isalive() else getattr(self.process, 'exitstatus', 0) or 0

    def close(self):
        self.process.close(force=True)


class Session:
    def __init__(self, owner, repo, cwd, rows, cols):
        self.id = uuid.uuid4().hex
        self.owner = owner
        self.repo = repo
        self.cwd = str(cwd)
        self.terminal = (WindowsTerminal if os.name == 'nt' else UnixTerminal)(cwd, rows, cols)
        self.rows, self.cols = rows, cols
        self.output = ''
        self.start = 0
        self.exited = False
        self.code = None
        self.lock = threading.Lock()
        self.input_lock = threading.Lock()
        threading.Thread(target=self.read_loop, daemon=True).start()

    def read_loop(self):
        try:
            while True:
                text, more = self.terminal.read()
                with self.lock:
                    self.output += text
                    excess = len(self.output) - MAX_OUTPUT
                    if excess > 0:
                        self.output = self.output[excess:]
                        self.start += excess
                if not more:
                    break
        finally:
            with self.lock:
                self.code = self.terminal.exit_code()
                self.exited = True

    def snapshot(self, offset):
        with self.lock:
            end = self.start + len(self.output)
            reset = offset < self.start or offset > end
            offset = self.start if reset else offset
            text = self.output[offset - self.start:offset - self.start + 65536]
            next_offset = offset + len(text)
            return {'id': self.id, 'repo': self.repo, 'cwd': self.cwd,
                    'rows': self.rows, 'cols': self.cols, 'text': text, 'offset': next_offset,
                    'reset': reset, 'exited': self.exited and next_offset == end, 'code': self.code}

    def close(self):
        self.terminal.close()


SESSIONS = {}
LOCK = threading.Lock()
RESTARTING = False


def has_running_sessions():
    with LOCK:
        return any(not session.exited for session in SESSIONS.values())


def prepare_reload():
    global RESTARTING
    with LOCK:
        if any(not session.exited for session in SESSIONS.values()):
            return False
        RESTARTING = True
    close_all()
    return True


def close_all():
    with LOCK:
        sessions = list(SESSIONS.values())
        SESSIONS.clear()
    for session in sessions:
        try:
            session.close()
        except OSError:
            pass


atexit.register(close_all)


def dimensions(data):
    rows, cols = data.get('rows', 24), data.get('cols', 80)
    if type(rows) is not int or type(cols) is not int or not 1 <= rows <= 500 or not 2 <= cols <= 1000:
        raise ValueError('无效的终端尺寸')
    return rows, cols


def terminal_action(data, repos):
    owner = data.get('owner')
    if not isinstance(owner, str) or not OWNER_PATTERN.fullmatch(owner):
        raise ValueError('无效的终端会话标识')
    op = data['op']
    if op == 'terminal_open':
        repo = data.get('repo')
        if not isinstance(repo, str) or repo not in repos:
            raise ValueError('请先选择仓库')
        directory = data.get('directory', '')
        if not isinstance(directory, str):
            raise ValueError('无效的终端目录')
        root = Path(repo).resolve()
        cwd = (root / directory).resolve()
        if not cwd.is_dir() or not cwd.is_relative_to(root):
            raise ValueError('终端目录必须是仓库中的文件夹')
        rows, cols = dimensions(data)
        with LOCK:
            if RESTARTING:
                raise ValueError('服务正在更新，请稍后重试')
            if len(SESSIONS) >= MAX_SESSIONS:
                raise ValueError('终端数量已达上限，请关闭不用的会话')
            session = Session(owner, repo, cwd, rows, cols)
            SESSIONS[session.id] = session
        return session.snapshot(0)
    if op == 'terminal_poll':
        offsets = data.get('offsets', {})
        if not isinstance(offsets, dict):
            raise ValueError('无效的终端输出位置')
        with LOCK:
            sessions = [session for session in SESSIONS.values() if session.owner == owner]
        return [session.snapshot(offsets.get(session.id, 0) if type(offsets.get(session.id)) is int else 0)
                for session in sessions]
    session_id = data.get('id')
    with LOCK:
        session = SESSIONS.get(session_id) if isinstance(session_id, str) else None
        if not session or session.owner != owner:
            raise ValueError('终端会话已关闭')
        if op == 'terminal_close':
            del SESSIONS[session_id]
    if op == 'terminal_close':
        session.close()
    elif op == 'terminal_input':
        text = data.get('text')
        if not isinstance(text, str) or len(text) > 16384:
            raise ValueError('终端输入过长')
        if session.exited:
            raise ValueError('终端已退出')
        with session.input_lock:
            session.terminal.write(text)
    elif op == 'terminal_resize':
        rows, cols = dimensions(data)
        if not session.exited and (rows, cols) != (session.rows, session.cols):
            session.terminal.resize(rows, cols)
            session.rows, session.cols = rows, cols
    else:
        raise ValueError('未知终端操作')
    return {'ok': True}
