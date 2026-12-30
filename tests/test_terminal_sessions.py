import os
from pathlib import Path
import json
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from unittest.mock import patch

import terminal_sessions as terminals


@unittest.skipIf(os.name == 'nt', 'PTY interrupt test requires a POSIX shell')
class TerminalSessionTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.repo = str(Path(self.directory.name).resolve())
        self.owner = 'a' * 32
        self.addCleanup(terminals.close_all)

    def request(self, op, **args):
        return terminals.terminal_action({'op': op, 'owner': self.owner, **args}, {self.repo})

    def wait_for_output(self, session_id, marker):
        deadline = time.monotonic() + 8
        offset = 0
        output = ''
        while time.monotonic() < deadline:
            session = next(s for s in self.request('terminal_poll', offsets={session_id: offset}) if s['id'] == session_id)
            output += session['text']
            offset = session['offset']
            if marker in output:
                return output
            time.sleep(.05)
        self.fail(f'PTY output did not contain {marker!r}: {output[-1000:]!r}')

    def test_session_remains_bound_to_repository_and_interrupts_foreground_job(self):
        with patch.dict(os.environ, {'SHELL': '/bin/sh'}):
            session = self.request('terminal_open', repo=self.repo)
        session_id = session['id']
        self.assertEqual(session['cwd'], self.repo)
        self.assertFalse(terminals.prepare_reload())
        self.request('terminal_input', id=session_id, text='echo STARTED_TEST; pwd; sleep 30\r')
        output = self.wait_for_output(session_id, '\r\nSTARTED_TEST\r\n' + self.repo)
        self.assertIn(self.repo, output)
        self.request('terminal_input', id=session_id, text='\x03')
        self.request('terminal_input', id=session_id, text='echo INTERRUPTED_TEST\r')
        self.wait_for_output(session_id, '\r\nINTERRUPTED_TEST\r\n')
        self.request('terminal_resize', id=session_id, rows=40, cols=100)
        session = self.request('terminal_poll')[0]
        self.assertEqual((session['rows'], session['cols']), (40, 100))
        self.request('terminal_close', id=session_id)
        self.assertEqual(self.request('terminal_poll'), [])

    def test_owner_and_start_directory_are_validated(self):
        with self.assertRaises(ValueError):
            self.request('terminal_open', repo=self.repo, directory='..')
        with patch.dict(os.environ, {'SHELL': '/bin/sh'}):
            session = self.request('terminal_open', repo=self.repo)
        other = {'owner': 'b' * 32, 'id': session['id']}
        self.assertEqual(self.request('terminal_poll', owner=other['owner']), [])
        with self.assertRaises(ValueError):
            self.request('terminal_input', **other, text='echo denied')
        with self.assertRaises(ValueError):
            self.request('terminal_close', **other)
        self.assertEqual(len(self.request('terminal_poll')), 1)

    def test_backend_hot_reload_keeps_shell_and_its_state(self):
        # Run a private copy: modifying its server.py must not restart the real Git Panel.
        runtime = Path(self.repo) / 'runtime'
        runtime.mkdir()
        source = Path(terminals.__file__).resolve().parent
        for name in ('server.py', 'terminal_sessions.py', 'terminal_bridge.py'):
            shutil.copy2(source / name, runtime / name)
        repo = Path(self.repo) / 'project'
        repo.mkdir()
        subprocess.run(['git', 'init', str(repo)], check=True, capture_output=True)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        with tempfile.TemporaryFile() as log:
            process = subprocess.Popen([sys.executable, str(runtime / 'server.py'), '--port', str(port),
                                        '--no-claude-hook', '--no-dsh-plugin'], stdout=log, stderr=log,
                                       env={**os.environ, 'SHELL': '/bin/sh'})
            def request(op, **args):
                data = json.dumps({'op': op, 'owner': self.owner, **args}).encode()
                req = urllib.request.Request(f'http://127.0.0.1:{port}/api', data=data,
                                             headers={'Content-Type': 'application/json', 'X-Local-Git-Panel': '1'})
                with urllib.request.urlopen(req, timeout=2) as response:
                    return json.load(response)['data']

            def wait_until(predicate):
                deadline = time.monotonic() + 12
                while time.monotonic() < deadline:
                    try:
                        result = predicate()
                        if result:
                            return result
                    except OSError:
                        pass
                    time.sleep(.1)
                log.seek(0)
                self.fail('Backend reload timed out: ' + log.read().decode(errors='replace')[-2000:])

            try:
                boot = wait_until(lambda: request('version'))['boot']
                request('repos', recentProject=str(repo))
                session = request('terminal_open', repo=str(repo))
                session_id = session['id']
                request('terminal_input', id=session_id,
                        text='GP_TEST=preserved; echo "BEFORE:$GP_TEST:$$"; sh -c \'echo "JOB:$$"; exec sleep 30\'\r')

                def terminal_output(marker):
                    sessions = request('terminal_poll')
                    return next((item['text'] for item in sessions if item['id'] == session_id and marker in item['text']), None)

                before = wait_until(lambda: terminal_output('\r\nJOB:'))
                job_pid = int(before.split('\r\nJOB:')[-1].splitlines()[0])
                with (runtime / 'server.py').open('a') as file:
                    file.write('\n# Trigger an actual backend restart.\n')
                wait_until(lambda: request('version')['boot'] != boot)
                self.assertIsNone(process.poll())
                os.kill(job_pid, 0)  # The foreground command is still running after the restart.
                boot = request('version')['boot']
                with (runtime / 'terminal_sessions.py').open('a') as file:
                    file.write('\nMAX_SESSIONS = 1\n')
                wait_until(lambda: request('version')['boot'] != boot)
                os.kill(job_pid, 0)  # Updating terminal code also preserves the live worker.
                request('terminal_input', id=session_id, text='\x03')
                request('terminal_input', id=session_id, text='echo "AFTER:$GP_TEST:$$"\r')
                after = wait_until(lambda: terminal_output('AFTER:preserved:'))
                shell_pid = before.split('BEFORE:preserved:')[-1].splitlines()[0].strip()
                self.assertTrue(shell_pid.isdecimal())
                self.assertIn('AFTER:preserved:' + shell_pid, after)
                request('terminal_close', id=session_id)
                self.assertEqual(request('terminal_poll'), [])
                # Once the old session closes, the worker can load the new terminal code.
                time.sleep(.7)
                request('repos', recentProject=str(repo))
                replacement = request('terminal_open', repo=str(repo))
                with self.assertRaises(urllib.error.HTTPError) as raised:
                    request('terminal_open', repo=str(repo))
                self.assertEqual(raised.exception.code, 400)
                self.assertIn('终端数量已达上限', json.load(raised.exception)['error'])
                request('terminal_close', id=replacement['id'])
            finally:
                if process.poll() is None:
                    process.send_signal(signal.SIGINT)
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
