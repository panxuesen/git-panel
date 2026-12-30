import os
from pathlib import Path
import tempfile
import time
import unittest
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
