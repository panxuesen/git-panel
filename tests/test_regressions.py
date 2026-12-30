"""Regression checks use only temporary repositories and local mock API responses."""
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import sqlite3
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.parse
import zipfile
from unittest.mock import patch
from contextlib import contextmanager

import server
import setup_env
import setup_node


class GitOperations(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='git-panel-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / 'local'
        self.repo.mkdir()
        self.git('init', '--initial-branch=main')
        self.git('config', 'user.name', '测试用户')
        self.git('config', 'user.email', 'test@example.com')
        self.git('config', 'commit.gpgsign', 'false')

    def git(self, *args):
        return server.git(str(self.repo), *args).strip()

    def op(self, op_name, **data):
        return server.local_action(op_name, str(self.repo), data)

    def write(self, text, name='中文.txt'):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')
        return path

    def commit_file(self, text, message='commit'):
        self.write(text)
        self.git('add', '-A')
        self.git('commit', '-m', message)
        return self.git('rev-parse', 'HEAD')

    def bare(self, name):
        path = self.root / (name + '.git')
        path.mkdir()
        server.git(str(path), 'init', '--bare')
        self.git('remote', 'add', name, str(path))
        return path

    def test_unborn_unstage_and_draft(self):
        file = self.write('第一版\n')
        self.op('stage', paths=[file.name])
        self.write('第二版\n')
        state = self.op('unstage', paths=[file.name])
        self.assertEqual(file.read_text(encoding='utf-8'), '第二版\n')
        self.assertEqual(state['files'][0]['code'], '??')
        self.op('stage', paths=[file.name])
        with patch.object(server, 'ai_complete', return_value='feat: 初始提交') as complete:
            draft = self.op('draft')
            self.assertIn('第二版', complete.call_args.args[1])
        self.assertEqual(draft['head'], '')
        state = self.op('commit', **draft)
        self.assertTrue(state['head'])
        self.assertEqual(state['files'], [])

    def test_snapshot_tracks_refs_without_false_refresh(self):
        self.commit_file('initial\n')
        self.git('branch', 'same')
        old = self.op('status')['workspaceVersion']
        self.assertEqual(old, self.op('status')['workspaceVersion'])
        self.git('switch', 'same')
        self.assertNotEqual(old, self.op('status')['workspaceVersion'])
        self.write('stage one\n')
        self.op('stage', paths=['中文.txt'])
        old = self.op('status')['workspaceVersion']
        self.write('stage two\n')
        self.op('stage', paths=['中文.txt'])
        self.assertNotEqual(old, self.op('status')['workspaceVersion'])

    def test_draft_rejects_index_change_during_request(self):
        self.commit_file('initial\n')
        self.write('requested\n')
        self.git('add', '-A')

        def edit_index(_config, prompt):
            self.assertIn('requested', prompt)
            self.write('changed concurrently\n')
            self.git('add', '-A')
            return 'feat: stale'

        with patch.object(server, 'ai_complete', side_effect=edit_index):
            with self.assertRaisesRegex(ValueError, '已变化'):
                self.op('draft')

    def test_push_uses_intended_branch_and_upstream(self):
        self.commit_file('initial\n')
        self.git('branch', 'other')
        expected = self.commit_file('main\n')
        self.git('switch', 'other')
        self.commit_file('other\n')
        origin = self.bare('origin')
        self.assertTrue(server.push_one(str(self.repo), 'origin', 'main', set_upstream=True)['ok'])
        self.assertEqual(server.git(str(origin), 'rev-parse', 'refs/heads/main').strip(), expected)
        self.assertEqual(self.git('config', 'branch.main.merge'), 'refs/heads/main')
        self.git('switch', 'main')
        second = self.bare('second')
        self.write('both remotes\n')
        result = server.repo_push(str(self.repo), {'branch': 'main', 'allRemotes': True, 'message': 'feat: both'})
        self.assertTrue(all(item['ok'] for item in result['pushed']))
        for remote in (origin, second):
            self.assertEqual(server.git(str(remote), 'rev-parse', 'refs/heads/main').strip(), result['head'])

    def test_remote_branch_rename_and_delete_update_tracking(self):
        base = self.commit_file('initial\n')
        origin = self.bare('origin')
        self.git('push', '-u', 'origin', 'main')
        self.git('branch', 'other')
        self.git('branch', '--set-upstream-to=origin/main', 'other')
        self.git('push', 'origin', 'main:existing')

        branch = next(r for r in self.op('status')['remoteBranches'] if r['name'] == 'origin/main')
        payload = {'name': branch['name'], 'hash': branch['hash']}
        with self.assertRaisesRegex(ValueError, '同名'):
            server.network_action('rename_remote_branch', str(self.repo), {**payload, 'newName': 'existing'})

        state = server.network_action('rename_remote_branch', str(self.repo), {**payload, 'newName': 'feature/new'})
        self.assertEqual(state['head'], base)
        self.assertEqual(state['branch'], 'main')
        self.assertEqual(state['upstream'], 'origin/feature/new')
        self.assertEqual(state['pushBranch'], 'feature/new')
        self.assertEqual(self.git('config', 'branch.other.merge'), 'refs/heads/feature/new')
        self.assertEqual(server.git(str(origin), 'rev-parse', 'refs/heads/feature/new').strip(), base)
        self.assertEqual(server.git(str(origin), 'rev-parse', '--verify', '--quiet',
                                    'refs/heads/main', ok=(0, 1)).strip(), '')

        branch = next(r for r in state['remoteBranches'] if r['name'] == 'origin/feature/new')
        self.commit_file('newer\n')
        self.git('push', 'origin', 'main:feature/new')
        with self.assertRaisesRegex(ValueError, '已变化'):
            server.network_action('delete_remote_branch', str(self.repo), {'name': branch['name'], 'hash': branch['hash']})

        branch = next(r for r in self.op('status')['remoteBranches'] if r['name'] == 'origin/feature/new')
        state = server.network_action('delete_remote_branch', str(self.repo), {'name': branch['name'], 'hash': branch['hash']})
        self.assertEqual(state['upstream'], '')
        self.assertEqual(state['pushBranch'], 'main')
        self.assertEqual({b['name'] for b in state['branches']}, {'main', 'other'})
        self.assertEqual(server.git(str(self.repo), 'config', '--get', 'branch.other.merge', ok=(0, 1)).strip(), '')
        self.assertEqual(server.git(str(origin), 'rev-parse', 'refs/heads/existing').strip(), base)

    def test_remote_branch_rename_is_atomic_when_deletion_is_rejected(self):
        base = self.commit_file('initial\n')
        origin = self.bare('origin')
        self.git('push', '-u', 'origin', 'main')
        server.git(str(origin), 'symbolic-ref', 'HEAD', 'refs/heads/main')
        server.git(str(origin), 'config', 'receive.denyDeleteCurrent', 'true')
        branch = next(r for r in self.op('status')['remoteBranches'] if r['name'] == 'origin/main')
        with self.assertRaisesRegex(ValueError, '远端分支操作失败'):
            server.network_action('rename_remote_branch', str(self.repo), {
                'name': branch['name'], 'hash': branch['hash'], 'newName': 'renamed',
            })
        self.assertEqual(server.git(str(origin), 'rev-parse', 'refs/heads/main').strip(), base)
        self.assertEqual(server.git(str(origin), 'rev-parse', '--verify', '--quiet',
                                    'refs/heads/renamed', ok=(0, 1)).strip(), '')
        self.assertEqual(self.op('status')['upstream'], 'origin/main')

    def test_rollback_preserves_ignored_parent(self):
        self.write('old', 'dir/file')
        self.git('add', '-A')
        self.git('commit', '-m', 'old')
        old = self.git('rev-parse', 'HEAD')
        (self.repo / 'dir/file').unlink()
        (self.repo / 'dir').rmdir()
        self.write('dir\n', '.gitignore')
        self.git('add', '-A')
        self.git('commit', '-m', 'new')
        ignored = self.write('keep this', 'dir')
        with self.assertRaisesRegex(ValueError, '被忽略文件'):
            self.op('rollback', commit=old)
        self.assertEqual(ignored.read_text(encoding='utf-8'), 'keep this')

    def test_merge_conflict_resolve_and_stash(self):
        self.commit_file('original\n')
        self.git('branch', 'incoming')
        self.commit_file('ours\n')
        self.git('switch', 'incoming')
        self.commit_file('theirs\n')
        self.git('switch', 'main')
        result = server.merge_into_current(str(self.repo), {
            'kind': 'local', 'source': 'incoming', 'branch': 'main', 'allowConflicts': True,
        })
        self.assertEqual(result['merged']['mode'], 'conflict')
        view = self.op('conflict_view', path='中文.txt')
        self.assertEqual(view['blocks'], 1)
        self.op('conflict_resolve', path='中文.txt', choice='incoming', index='all', sha=view['sha'])
        self.op('conflict_mark', path='中文.txt')
        result = self.op('merge_commit')
        self.assertFalse(result['merging'])
        self.assertEqual((self.repo / '中文.txt').read_text(encoding='utf-8'), 'theirs\n')
        self.write('uncommitted\n')
        self.write('new file\n', 'another.txt')
        self.assertEqual(self.op('stash')['files'], [])
        result = self.op('stash_pop')
        self.assertEqual(len(result['files']), 2)

    def test_stash_with_optional_message(self):
        self.commit_file('original\n')
        self.write('changed\n')
        state = self.op('stash', message='切需求前的临时改动')
        self.assertEqual(state['files'], [])
        stashes = server.stash_list(str(self.repo))
        self.assertEqual(len(stashes), 1)
        self.assertIn('切需求前的临时改动', stashes[0]['message'])
        self.op('stash_pop')
        self.write('changed again\n')
        self.op('stash')
        self.assertEqual(len(server.stash_list(str(self.repo))), 1)
        self.write('third\n')
        with self.assertRaisesRegex(ValueError, '格式无效'):
            self.op('stash', message=123)

    def test_agent_folders_are_added_to_git_exclude(self):
        self.commit_file('base\n')
        exclude = self.repo / '.git' / 'info' / 'exclude'
        exclude.parent.mkdir(parents=True, exist_ok=True)
        exclude.write_text('# keep me\n*.log\n', encoding='utf-8')
        (self.repo / '.claude').mkdir()
        (self.repo / '.claude' / 'settings.local.json').write_text('{}', encoding='utf-8')
        (self.repo / '.workbuddy-ai' / 'memory').mkdir(parents=True)
        (self.repo / '.workbuddy-ai' / 'memory' / 'a.md').write_text('x', encoding='utf-8')
        (self.repo / '.workbuddy').mkdir()
        (self.repo / '.workbuddy' / 'state.json').write_text('{}', encoding='utf-8')
        self.assertEqual(server.repo_summary(str(self.repo))['changes'], 0)
        text = exclude.read_text(encoding='utf-8')
        self.assertTrue(text.startswith('# keep me\n*.log\n'))
        for pattern in ('.claude/', '.codex/', '.dsh/', '.workbuddy/', '.workbuddy-ai/'):
            self.assertEqual(text.count(pattern), 1)
        server.repo_summary(str(self.repo))  # idempotent: nothing is appended twice
        self.assertEqual(exclude.read_text(encoding='utf-8'), text)
        self.assertFalse((self.repo / '.gitignore').exists())

    def test_open_in_folder(self):
        folder = self.repo / 'sub'
        folder.mkdir()
        file = folder / 'a.txt'
        file.write_text('x', encoding='utf-8')
        calls = []

        class Process:
            def wait(self):
                return 0

        def popen(command, **kwargs):
            calls.append((command, kwargs))
            return Process()

        with patch.object(server.subprocess, 'Popen', side_effect=popen), \
                patch.object(server, 'IS_WINDOWS', False), patch.object(server.sys, 'platform', 'darwin'):
            self.assertEqual(self.op('open_in_folder', path='sub'), {'path': str(folder.resolve()), 'kind': 'dir'})
            self.assertEqual(self.op('open_in_folder', path='sub/a.txt'), {'path': str(file.resolve()), 'kind': 'file'})
            self.assertEqual(self.op('open_in_folder', path=''), {'path': str(self.repo.resolve()), 'kind': 'dir'})
        self.assertEqual(calls[0][0], ['open', str(folder.resolve())])
        self.assertEqual(calls[1][0], ['open', '-R', str(file.resolve())])
        self.assertEqual(calls[2][0], ['open', str(self.repo.resolve())])
        with patch.object(server.subprocess, 'Popen', side_effect=popen), \
                patch.object(server, 'IS_WINDOWS', True):
            self.op('open_in_folder', path='sub')
            self.op('open_in_folder', path='sub/a.txt')
        self.assertEqual(calls[3][0], ['explorer', str(folder.resolve())])
        self.assertEqual(calls[4][0], ['explorer', '/select,', str(file.resolve())])
        with patch.object(server.subprocess, 'Popen', side_effect=popen), \
                patch.object(server, 'IS_WINDOWS', False), patch.object(server.sys, 'platform', 'linux'):
            self.op('open_in_folder', path='sub/a.txt')
        self.assertEqual(calls[5][0], ['xdg-open', str(folder.resolve())])
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('open_in_folder', path='../outside')
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('open_in_folder', path='.git/config')
        with self.assertRaisesRegex(ValueError, '不存在'):
            self.op('open_in_folder', path='missing')

    def test_tree_marks_git_ignored_entries(self):
        self.commit_file('base\n')
        (self.repo / '.gitignore').write_text('ignored.txt\nignored-dir/\n', encoding='utf-8')
        (self.repo / 'ignored.txt').write_text('x', encoding='utf-8')
        (self.repo / 'ignored-dir').mkdir()
        (self.repo / 'ignored-dir' / 'a.txt').write_text('x', encoding='utf-8')
        (self.repo / 'kept.txt').write_text('x', encoding='utf-8')
        entries = {entry['name']: entry for entry in self.op('list_dir', path='')}
        self.assertTrue(entries['ignored.txt']['ignored'])
        self.assertTrue(entries['ignored-dir']['ignored'])
        self.assertFalse(entries['kept.txt']['ignored'])
        self.assertFalse(entries['.gitignore']['ignored'])
        nested = {entry['name']: entry for entry in self.op('list_dir', path='ignored-dir')}
        self.assertTrue(nested['a.txt']['ignored'])

    def test_create_rename_and_delete_entries(self):
        self.commit_file('base\n')
        created = self.op('create_entry', path='', name='docs', kind='dir')
        self.assertEqual(created['path'], 'docs')
        self.assertTrue((self.repo / 'docs').is_dir())
        created_file = self.op('create_entry', path='docs', name='note.md', kind='file')
        self.assertEqual(created_file['path'], 'docs/note.md')
        self.assertEqual((self.repo / 'docs' / 'note.md').read_text(encoding='utf-8'), '')
        with self.assertRaisesRegex(ValueError, '已存在同名'):
            self.op('create_entry', path='docs', name='note.md', kind='file')
        with self.assertRaisesRegex(ValueError, '名称无效'):
            self.op('create_entry', path='', name='', kind='file')
        with self.assertRaisesRegex(ValueError, '名称不能包含'):
            self.op('create_entry', path='', name='a/b', kind='file')
        with self.assertRaisesRegex(ValueError, '名称不能包含'):
            self.op('create_entry', path='', name='.git', kind='dir')
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('create_entry', path='../outside', name='x', kind='file')
        renamed = self.op('rename_entry', path='docs/note.md', name='readme.md')
        self.assertEqual(renamed['path'], 'docs/readme.md')
        self.assertEqual(renamed['oldPath'], 'docs/note.md')
        self.assertTrue((self.repo / 'docs' / 'readme.md').is_file())
        self.assertFalse((self.repo / 'docs' / 'note.md').exists())
        renamed_dir = self.op('rename_entry', path='docs', name='guides')
        self.assertEqual(renamed_dir['path'], 'guides')
        self.assertTrue((self.repo / 'guides' / 'readme.md').is_file())
        with self.assertRaisesRegex(ValueError, '已存在同名'):
            self.op('rename_entry', path='guides', name='中文.txt')
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('rename_entry', path='', name='x')
        calls = []

        def fake_recycle(path):
            calls.append(path)
            if path.is_dir():
                server.shutil.rmtree(path)
            else:
                path.unlink()

        with patch.object(server, 'recycle_path', side_effect=fake_recycle):
            deleted = self.op('delete_entry', path='guides/readme.md')
            self.assertEqual(deleted['path'], 'guides/readme.md')
            self.assertFalse((self.repo / 'guides' / 'readme.md').exists())
            deleted_dir = self.op('delete_entry', path='guides')
            self.assertEqual(deleted_dir['path'], 'guides')
            self.assertFalse((self.repo / 'guides').exists())
        self.assertEqual([str(path) for path in calls],
                         [str((self.repo / 'guides' / 'readme.md').resolve()), str((self.repo / 'guides').resolve())])
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('delete_entry', path='')
        with self.assertRaisesRegex(ValueError, '不存在'):
            self.op('delete_entry', path='missing')

    def test_case_only_rename(self):
        self.commit_file('base\n')
        (self.repo / 'foo.txt').write_text('x', encoding='utf-8')
        result = self.op('rename_entry', path='foo.txt', name='Foo.txt')
        self.assertEqual(result['path'], 'Foo.txt')
        self.assertIn('Foo.txt', os.listdir(self.repo))
        self.assertNotIn('foo.txt', os.listdir(self.repo))

    def test_copy_cut_and_paste_entries(self):
        self.commit_file('base\n')
        (self.repo / 'src').mkdir()
        (self.repo / 'src' / 'a.txt').write_text('hello', encoding='utf-8')
        (self.repo / 'dest').mkdir()
        result = self.op('paste_entries', target='dest', sources=['src/a.txt'], cut=False)
        self.assertEqual(result['paths'], ['dest/a.txt'])
        self.assertEqual((self.repo / 'dest' / 'a.txt').read_text(encoding='utf-8'), 'hello')
        self.assertTrue((self.repo / 'src' / 'a.txt').is_file())
        result = self.op('paste_entries', target='dest', sources=['src'], cut=False)
        self.assertEqual(result['paths'], ['dest/src'])
        self.assertEqual((self.repo / 'dest' / 'src' / 'a.txt').read_text(encoding='utf-8'), 'hello')
        with self.assertRaisesRegex(ValueError, '已存在同名项目'):
            self.op('paste_entries', target='dest', sources=['src/a.txt'], cut=False)
        with self.assertRaisesRegex(ValueError, '不能把文件夹复制到它自己里面'):
            self.op('paste_entries', target='src', sources=['src'], cut=False)
        with self.assertRaisesRegex(ValueError, '目标文件夹不存在'):
            self.op('paste_entries', target='dest/a.txt', sources=['src'], cut=False)
        with self.assertRaisesRegex(ValueError, '没有可粘贴'):
            self.op('paste_entries', target='dest', sources=[], cut=False)
        (self.repo / 'dest' / 'a.txt').unlink()
        result = self.op('paste_entries', target='dest', sources=['src/a.txt'], cut=True)
        self.assertEqual(result['paths'], ['dest/a.txt'])
        self.assertFalse((self.repo / 'src' / 'a.txt').exists())
        self.assertEqual((self.repo / 'dest' / 'a.txt').read_text(encoding='utf-8'), 'hello')
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('paste_entries', target='dest', sources=['../outside'], cut=False)
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            self.op('paste_entries', target='dest', sources=['.git/config'], cut=False)
        other = self.root / 'other'
        other.mkdir()
        server.git(other, 'init', '--initial-branch=main')
        server.REPOS.add(str(other.resolve()))
        (other / 'from-other.txt').write_text('other', encoding='utf-8')
        result = self.op('paste_entries', target='dest', sources=['from-other.txt'], cut=False,
                         sourceRepo=str(other.resolve()))
        self.assertEqual(result['paths'], ['dest/from-other.txt'])
        self.assertEqual((self.repo / 'dest' / 'from-other.txt').read_text(encoding='utf-8'), 'other')
        self.assertIn('sourceSnapshot', result)
        (other / 'cut-me.txt').write_text('cut', encoding='utf-8')
        result = self.op('paste_entries', target='dest', sources=['cut-me.txt'], cut=True,
                         sourceRepo=str(other.resolve()))
        self.assertEqual(result['paths'], ['dest/cut-me.txt'])
        self.assertFalse((other / 'cut-me.txt').exists())
        self.assertEqual((self.repo / 'dest' / 'cut-me.txt').read_text(encoding='utf-8'), 'cut')
        with self.assertRaisesRegex(ValueError, '源仓库不可用'):
            self.op('paste_entries', target='dest', sources=['x'], cut=False,
                    sourceRepo=str(self.root / 'unknown'))

    def test_file_view_blame_and_safe_save(self):
        file = self.repo / 'example.txt'
        file.write_bytes(b'first\r\nsecond\r\n')
        commit = self.commit_file('other\n')
        opened = self.op('read_file', path=file.name)
        self.assertTrue(opened['editable'])
        self.assertEqual(self.op('blame', source='file', side='new', line=1, path=file.name,
                                 revision=opened['revision'])['hash'], commit)
        edited = self.op('write_file', path=file.name, revision=opened['revision'], content='first\nchanged\n')
        self.assertEqual(file.read_bytes(), b'first\r\nchanged\r\n')
        self.assertEqual(edited['snapshot']['files'][0]['path'], file.name)
        self.assertTrue(self.op('blame', source='file', side='new', line=2, path=file.name)['uncommitted'])
        self.assertEqual(self.op('blame', source='file', side='new', line=2, path=file.name,
                                 content='inserted\nfirst\nchanged\n')['hash'], commit)
        with self.assertRaisesRegex(ValueError, '已被其他程序修改'):
            self.op('write_file', path=file.name, revision=opened['revision'], content='stale')
        self.assertEqual(file.read_bytes(), b'first\r\nchanged\r\n')

    def test_file_view_untracked_and_non_utf8(self):
        self.commit_file('tracked\n')
        file = self.write('untracked\n', 'new.txt')
        self.assertTrue(self.op('blame', source='file', side='new', line=1, path=file.name)['uncommitted'])
        file.write_bytes(b'\xff\xfe')
        opened = self.op('read_file', path=file.name)
        self.assertFalse(opened['editable'])
        with self.assertRaisesRegex(ValueError, '不是可编辑'):
            self.op('write_file', path=file.name, revision=opened['revision'], content='new')
        with self.assertRaises(ValueError):
            self.op('write_file', path='../outside', revision=opened['revision'], content='new')

    def test_large_file_save_through_http_and_cross_origin_access(self):
        self.commit_file('original\n')
        file = self.write('original\n', 'large.txt')
        content = '中' * 100_000 + '\n'
        revision = self.op('read_file', path=file.name)['revision']
        with server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as httpd:
            port = httpd.server_port
            host = f'127.0.0.1:{port}'
            same_origin = 'http://' + host
            other_origin = 'http://127.0.0.1:53498'
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                def request(data, origin):
                    body = json.dumps(data)
                    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=60)
                    try:
                        conn.request('POST', '/api', body, {
                            'Content-Type': 'application/json', 'X-Local-Git-Panel': '1', 'Origin': origin,
                        })
                        response = conn.getresponse()
                        return response.status, response.read()
                    finally:
                        conn.close()

                repo = str(self.repo.resolve())
                with patch.object(server, 'PORT', port, create=True), patch.object(server, 'REPOS', {repo}):
                    status, body = request({'op': 'write_file', 'repo': repo, 'path': file.name,
                                            'revision': revision, 'content': content}, same_origin)
                    self.assertEqual(status, 200, body[:400])
                    self.assertEqual(file.read_text(encoding='utf-8'), content)
                    status, body = request({'op': 'blame', 'source': 'file', 'repo': repo, 'path': file.name,
                                            'side': 'new', 'line': 1, 'content': content}, same_origin)
                    self.assertEqual(status, 200, body[:400])
                    self.assertEqual(request({'op': 'ai_config'}, other_origin)[0], 403)
                    self.assertEqual(request({'op': 'version', 'extra': content}, same_origin)[0], 400)
                    self.assertEqual(request({'op': 'version'}, same_origin)[0], 200)
                    with patch.object(server, 'save_dsh_session') as save:
                        self.assertEqual(request({'op': 'dsh_current', 'session': 'session-1234'}, other_origin)[0], 200)
                        save.assert_called_once_with('session-1234')
            finally:
                httpd.shutdown()
                thread.join(timeout=5)

    def test_metadata_and_symlink_paths_are_protected(self):
        file = self.write('keep\n', 'a.txt')
        with self.assertRaisesRegex(ValueError, '无效的路径'):
            server.repo_child(self.repo, '.GIT/config', for_write=True)
        link = self.repo / 'link.txt'
        try:
            link.symlink_to(file)
        except OSError as exc:
            self.skipTest(f'无法创建符号链接：{exc}')
        revision = self.op('read_file', path=file.name)['revision']
        with self.assertRaisesRegex(ValueError, '符号链接'):
            self.op('write_file', path=link.name, revision=revision, content='changed')
        with self.assertRaisesRegex(ValueError, '符号链接'):
            self.op('rename_entry', path=link.name, name='other.txt')
        with patch.object(server, 'recycle_path') as recycle:
            with self.assertRaisesRegex(ValueError, '符号链接'):
                self.op('delete_entry', path=link.name)
            recycle.assert_not_called()
        self.assertEqual(file.read_text(encoding='utf-8'), 'keep\n')

    def test_cross_repository_paste_locks_both_in_the_same_order(self):
        repos = [str(self.repo.resolve()), str((self.root / 'other').resolve())]
        held = []

        @contextmanager
        def lock(path):
            held.append(path)
            try:
                yield
            finally:
                held.pop()

        def paste(*args):
            self.assertEqual(held, sorted(repos))

        with patch.object(server, 'REPOS', set(repos)), patch.object(server, 'repo_lock', lock), \
                patch.object(server, 'local_action', side_effect=paste):
            for source, target in (repos, repos[::-1]):
                server.action({'op': 'paste_entries', 'repo': target, 'sourceRepo': source})
                self.assertEqual(held, [])

    def test_failed_cut_preserves_destination(self):
        file = self.write('keep', 'source/file.txt')
        destination = self.repo / 'target'
        destination.mkdir()

        def failed_move(src, dst):
            Path(dst).write_bytes(Path(src).read_bytes())
            raise OSError('模拟磁盘错误')

        with patch.object(server.shutil, 'move', side_effect=failed_move):
            with self.assertRaisesRegex(ValueError, '请检查源文件和目标位置'):
                self.op('paste_entries', target='target', sources=['source/file.txt'], cut=True)
        self.assertEqual(file.read_text(), 'keep')
        self.assertEqual((destination / file.name).read_text(), 'keep')

    def test_version_rollback_and_blame(self):
        first = self.commit_file('first\n')
        self.commit_file('second\n')
        self.assertEqual(self.op('commit_detail', commit=first)['files'][0]['path'], '中文.txt')
        self.assertFalse(self.op('blame', source='commit', commit=first, side='new', line=1, path='中文.txt')['uncommitted'])
        result = self.op('rollback', commit=first)
        self.assertEqual(result['rolledBack']['files'], 1)
        self.assertIn('first', self.op('diff', path='中文.txt')['patch'])
        self.op('discard', paths=['中文.txt'])
        self.assertEqual(self.op('status')['files'], [])
        self.write('{"version":"1.2.3"}\n', 'package.json')
        result = server.bump_version(str(self.repo))
        self.assertEqual(result['bumped']['to'], '1.2.4')

    def test_bump_desktop_version_updates_lockfile(self):
        desktop = self.repo / 'desktop'
        desktop.mkdir()
        (desktop / 'package.json').write_text('{\n  "version": "1.2.3"\n}\n', encoding='utf-8')
        (desktop / 'package-lock.json').write_text(json.dumps({
            'name': 'desktop', 'version': '1.2.3',
            'packages': {'': {'name': 'desktop', 'version': '1.2.3'}},
        }), encoding='utf-8')
        result = server.bump_version(str(self.repo))
        self.assertEqual(result['bumped']['to'], '1.2.4')
        self.assertEqual(result['bumped']['file'], 'desktop/package.json')
        self.assertEqual(json.loads((desktop / 'package.json').read_text())['version'], '1.2.4')
        lock = json.loads((desktop / 'package-lock.json').read_text())
        self.assertEqual(lock['version'], '1.2.4')
        self.assertEqual(lock['packages']['']['version'], '1.2.4')

    def test_bump_desktop_version_preserves_package_if_lockfile_invalid(self):
        package = self.write('{"version": "1.2.3"}\n', 'desktop/package.json')
        lockfile = self.write('invalid json', 'desktop/package-lock.json')
        original = package.read_bytes()
        with self.assertRaises(ValueError):
            server.bump_version(str(self.repo))
        self.assertEqual(package.read_bytes(), original)
        self.assertEqual(lockfile.read_text(), 'invalid json')


class CodexProjects(unittest.TestCase):
    def test_watch_switches_to_unregistered_project_without_git(self):
        with tempfile.TemporaryDirectory(prefix='git-panel-codex-') as tmp:
            project = Path(tmp) / 'project-hub'
            project.mkdir()
            thread = '00000000-0000-0000-0000-000000000001'
            db = Path(tmp) / 'state_5.sqlite'
            with sqlite3.connect(db) as connection:
                connection.execute('CREATE TABLE threads (id TEXT, cwd TEXT, project_id TEXT)')
                connection.execute('INSERT INTO threads VALUES (?, ?, NULL)', (thread, str(project)))
            with patch.object(server, 'CODEX_HOME', Path(tmp)), patch.object(server, 'IS_WINDOWS', False), \
                    patch.object(server, 'codex_state', return_value={}), \
                    patch.object(server, 'codex_owner_route', return_value=f'/local/{thread}'.encode()), \
                    patch.object(server.subprocess, 'check_output', return_value='123'):
                result = server.action({'op': 'watch_project', 'followSource': 'codex',
                                        'previous': ['Codex', str(Path(tmp) / 'old-project')]})
                self.assertEqual(result['context']['project'], str(project.resolve()))
                self.assertEqual(result['context']['name'], 'project-hub')
                self.assertEqual(result['repos'], [])
                self.assertIsNone(result['snapshot'])
                self.assertFalse((project / '.git').exists())


class DshProjects(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='git-panel-dsh-')
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.project = root / 'project'
        self.project.mkdir()
        self.older = root / 'older'
        self.older.mkdir()
        self.dsh = root / '.dsh'
        (self.dsh / 'storages' / 'session_projcache' / 'sessions').mkdir(parents=True)
        (self.dsh / 'sessions').mkdir()
        self.leveldb = root / 'leveldb'
        self.leveldb.mkdir()
        home = patch.object(server, 'DSH_HOME', self.dsh)
        home.start()
        self.addCleanup(home.stop)
        storage = patch.object(server, 'dsh_local_storage_dirs', return_value=[self.leveldb])
        storage.start()
        self.addCleanup(storage.stop)
        self.report = root / 'dsh-session.json'
        report = patch.object(server, 'DSH_SESSION_FILE', self.report)
        report.start()
        self.addCleanup(report.stop)

    def session(self, session_id, activity):
        folder = self.dsh / 'sessions' / '--root--' / session_id
        folder.mkdir(parents=True, exist_ok=True)
        log = folder / 'session.v4.jsonl.zstd'
        log.write_bytes(b'')
        os.utime(log, (activity, activity))

    def write_workspaces(self, entries):
        tables = {}
        for index, (title, path, sessions) in enumerate(entries):
            tables[str(index)] = {'path': str(path), 'title': title,
                                  'sessionIds': [session for session, _ in sessions]}
            for session, activity in sessions:
                self.session(session, activity)
        (self.dsh / 'storages' / 'workspace.json').write_text(json.dumps({
            'global': {'archivedSessionIds': []},
            'tables': {'workspaces': tables},
        }), encoding='utf-8')

    def test_falls_back_to_most_recent_session(self):
        self.write_workspaces([
            ('项目', self.project, [('session-a1', 1000)]),
            ('旧项目', self.older, [('session-b2', 2000)]),
        ])
        current = server.active_dsh_project()
        self.assertEqual(current['project'], str(self.older.resolve()))
        self.assertEqual(current['source'], 'DSH')
        self.assertEqual(current['session'], 'session-b2')
        context = server.action({'op': 'context', 'followSource': 'dsh'})
        self.assertEqual(context['project'], str(self.older.resolve()))

    def test_local_storage_current_session_wins(self):
        self.write_workspaces([
            ('项目', self.project, [('session-a1', 1000)]),
            ('旧项目', self.older, [('session-b2', 2000)]),
        ])
        (self.leveldb / '000003.log').write_bytes(
            b'_dsh-app://app\x00\x01dsh.sessions.current=\x01{"sessionId":"session-b2"}\x01'
            b'_dsh-app://app\x00\x01dsh.sessions.current=\x01{"sessionId":"session-a1"}\x01')
        self.assertEqual(server.dsh_current_session(), 'session-a1')
        self.assertEqual(server.active_dsh_project()['project'], str(self.project.resolve()))

    def test_projection_cache_supplies_unregistered_session(self):
        (self.dsh / 'storages' / 'session_projcache' / 'sessions' / 'session-cached.json').write_text(
            json.dumps({'version': 7, 'record': {
                'identity': {'cwd': str(self.project), 'formatVersion': 4, 'createdAt': 1},
                'rows': {},
            }}), encoding='utf-8')
        self.assertEqual(server.active_dsh_project()['project'], str(self.project.resolve()))

    def test_missing_sessions_report_reasons(self):
        self.assertEqual(server.active_dsh_project()['reason'], 'no-session')
        with patch.object(server, 'DSH_HOME', self.dsh / 'missing'):
            self.assertEqual(server.active_dsh_project()['reason'], 'unavailable')

    def test_repos_request_can_include_selected_snapshot(self):
        self.write_workspaces([('项目', self.project, [('session-a1', 1000)])])
        options = {}

        def listing(context, **kwargs):
            options.update(kwargs)
            return {'context': context, 'repos': [], 'snapshot': None}

        with patch.object(server, 'repo_listing', side_effect=listing):
            server.action({'op': 'repos', 'followSource': 'dsh', 'withSnapshot': True})
        self.assertTrue(options['with_snapshot'])

    def test_reported_session_is_immediate_but_stale_report_loses(self):
        self.write_workspaces([
            ('项目', self.project, [('session-a1', 1000)]),
            ('旧项目', self.older, [('session-b2', 2000)]),
        ])
        log = self.leveldb / '000003.log'
        log.write_bytes(b'dsh.sessions.current=\x01{"sessionId":"session-a1"}')
        os.utime(log, (100, 100))
        server.save_dsh_session('session-b2')
        os.utime(self.report, (150, 150))
        self.assertEqual(server.active_dsh_project()['project'], str(self.older.resolve()))
        # A newer localStorage write (or a report left behind after uninstalling the
        # plugin) must not keep following an old report forever.
        os.utime(log, (200, 200))
        self.assertEqual(server.active_dsh_project()['project'], str(self.project.resolve()))

    def test_dsh_current_report_endpoint(self):
        result = server.action({'op': 'dsh_current', 'session': 'session-a1'})
        self.assertEqual(result, {'session': 'session-a1'})
        self.assertEqual(json.loads(self.report.read_text(encoding='utf-8'))['session'], 'session-a1')
        with self.assertRaises(ValueError):
            server.action({'op': 'dsh_current', 'session': '../not-a-session'})

    def test_foreground_agent_recognizes_dsh(self):
        previous = server.last_foreground_agent
        server.last_foreground_agent = None
        self.addCleanup(setattr, server, 'last_foreground_agent', previous)
        with patch.object(server, 'IS_WINDOWS', False), patch.object(
            server.subprocess, 'check_output', return_value='dsh'
        ):
            self.assertEqual(server.foreground_agent(), 'dsh')


class StartupChecks(unittest.TestCase):
    def test_api_origin_allows_dsh_app_and_dsh_web(self):
        host = '127.0.0.1:4368'
        self.assertTrue(server.allowed_api_origin('', host))
        self.assertTrue(server.allowed_api_origin('http://' + host, host))
        self.assertTrue(server.allowed_api_origin('dsh-app://app', host))
        self.assertTrue(server.allowed_api_origin('http://127.0.0.1:53498', host))
        self.assertTrue(server.allowed_api_origin('http://localhost:53498', host))
        self.assertFalse(server.allowed_api_origin('https://example.com', host))
        self.assertFalse(server.allowed_api_origin('http://127.0.0.1:53498.evil.test', host))
        self.assertFalse(server.allowed_api_origin('null', host))

    def test_desktop_package_includes_dsh_plugin(self):
        source = (Path(__file__).resolve().parents[1] / 'desktop' / 'scripts' / 'package.cjs').read_text(encoding='utf-8')
        self.assertIn("path.join(root, 'dsh-plugin')", source)

    def test_dsh_plugin_is_installed_once_at_startup(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / '.dsh'
            profile = home / 'profiles' / 'desktop'
            profile.mkdir(parents=True)
            manifest_path = profile / 'package.json'
            manifest_path.write_text(json.dumps({
                'name': 'dsh-profile-desktop',
                'dependencies': {'something-else': '1.0.0'},
                'dsh': {'profile': {'bundles': ['@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']}},
            }), encoding='utf-8')
            other = home / 'profiles' / 'headless'
            other.mkdir(parents=True)
            (other / 'package.json').write_text(json.dumps({
                'name': 'dsh-profile-headless',
                'dsh': {'profile': {'bundles': ['@deepseek-ai/dsh-base']}},
            }), encoding='utf-8')
            with patch.object(server, 'DSH_HOME', home):
                first = server.install_dsh_plugin()
                self.assertIn('desktop: 已启用', first)
                self.assertNotIn('headless', first)  # no web surface -> not offered to the plugin installer
                manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
                self.assertEqual(manifest['dependencies']['something-else'], '1.0.0')
                self.assertEqual(manifest['dependencies'][server.DSH_PLUGIN_NAME],
                                 'link:' + server.DSH_PLUGIN_DIR.resolve().as_posix())
                self.assertEqual(manifest['dsh']['profile']['bundles'][-1], server.DSH_PLUGIN_NAME)
                self.assertEqual(manifest['dsh']['profile']['bundles'].count(server.DSH_PLUGIN_NAME), 1)
                link = profile / 'node_modules' / '@local' / 'git-panel-link'
                self.assertTrue(link.is_symlink())
                self.assertEqual(link.resolve(), server.DSH_PLUGIN_DIR.resolve())
                unchanged = json.loads((other / 'package.json').read_text(encoding='utf-8'))
                self.assertNotIn(server.DSH_PLUGIN_NAME, unchanged['dsh']['profile']['bundles'])
                before = manifest_path.read_text(encoding='utf-8')
                second = server.install_dsh_plugin()
                self.assertIn('desktop: 已是最新', second)
                self.assertEqual(manifest_path.read_text(encoding='utf-8'), before)
            with patch.object(server, 'DSH_HOME', Path(directory) / 'absent'):
                self.assertIn('未检测到 DeepSeek Harness', server.install_dsh_plugin())

    def test_node_compatibility(self):
        for value in ('v20.19.0', 'v22.12.0', 'v24.0.0'):
            self.assertTrue(setup_node.compatible(value))
        for value in ('v18.20.0', 'v20.18.0', 'v21.9.0', 'v22.11.0'):
            self.assertFalse(setup_node.compatible(value))

    def test_node_reuses_compatible_runtime(self):
        with tempfile.TemporaryDirectory() as directory:
            old = Path(directory) / 'old'
            usable = Path(directory) / 'usable'
            with patch.dict(os.environ), patch.object(
                setup_node, 'candidate_dirs', return_value=[old, usable]
            ), patch.object(setup_node, 'probe', side_effect=[None, 'v22.12.0']), patch.object(
                setup_node, 'download_node', side_effect=AssertionError('已有兼容版本，不应下载')
            ):
                setup_node.prepare_node()
                self.assertEqual(os.environ['PATH'].split(os.pathsep)[0], str(usable.resolve()))

    def test_windows_node_download_recovers_bad_cache(self):
        name = 'node-v22.24.0-win-x64'
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr(name + '/node.exe', b'node')
            archive.writestr(name + '/npm.cmd', b'npm')
        data = buffer.getvalue()
        digest = hashlib.sha256(data).hexdigest()

        def download(url, destination=None):
            if destination is None:
                return f'{digest}  {name}.zip\n'.encode()
            destination.write_bytes(data)
            return digest

        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            (cache / name).mkdir()
            with patch.object(setup_node, 'NODE_CACHE', cache), patch.object(
                setup_node, 'WINDOWS', True
            ), patch.object(setup_node, 'distribution_platform', return_value='win-x64'), patch.object(
                setup_node, 'fetch', side_effect=download
            ), patch.object(setup_node, 'probe', side_effect=lambda folder: 'v22.24.0' if (folder / 'node.exe').exists() else None):
                repaired = setup_node.download_node()
            self.assertTrue((repaired / 'node.exe').is_file())
            self.assertNotEqual(repaired, cache / name)

    def test_packaged_frontend_accepts_relative_asset_paths(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(setup_env, 'WEB', Path(directory)):
            dist = Path(directory) / 'dist'
            assets = dist / 'assets'
            assets.mkdir(parents=True)
            (dist / 'index.html').write_text('<script src="./assets/index.js"></script><link href="./assets/index.css">')
            (assets / 'index.js').touch()
            self.assertFalse(setup_env.desktop_frontend_ready())
            (assets / 'index.css').touch()
            self.assertTrue(setup_env.desktop_frontend_ready())

    def test_desktop_reuses_existing_git_panel(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(setup_env, 'ROOT', Path(directory)), patch.object(
            setup_env, 'desktop_service_ready', return_value=True
        ), patch.object(setup_env.subprocess, 'Popen') as launch:
            setup_env.start_desktop_service()
            launch.assert_not_called()
            self.assertEqual((Path(directory) / '.desktop-port').read_text(), '4368')

    def test_desktop_avoids_unrelated_port_listener(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(setup_env, 'ROOT', Path(directory)), patch.object(
            setup_env, 'desktop_service_ready', return_value=False
        ), patch.object(setup_env, 'port_open', return_value=True), patch.object(
            setup_env, 'release_port'
        ) as release, patch.object(setup_env.subprocess, 'Popen') as launch, patch.object(
            setup_env, 'wait_for_service'
        ) as wait:
            setup_env.start_desktop_service()
            release.assert_not_called()
            port = int((Path(directory) / '.desktop-port').read_text())
            self.assertNotEqual(port, 4368)
            self.assertIn('--desktop', launch.call_args.args[0])
            self.assertIn(str(port), launch.call_args.args[0])
            wait.assert_called_once()

    def test_windows_netstat_fallback(self):
        output = ('  TCP    127.0.0.1:4368  0.0.0.0:0  LISTENING  42\n'
                  '  TCP    127.0.0.1:4368  127.0.0.1:10000  ESTABLISHED  43\n'
                  '  TCP    [::]:4368  [::]:0  LISTENING  44\n')
        responses = [subprocess.CompletedProcess([], 1, '', 'unsupported'),
                     subprocess.CompletedProcess([], 0, output, '')]
        with patch.object(setup_env.os, 'name', 'nt'), patch.object(setup_env.subprocess, 'run', side_effect=responses):
            self.assertEqual(setup_env.listening_pids(4368), {42, 44})

    def test_incomplete_ai_response_recovery(self):
        config = dict(server.AI_DEFAULT, base_url='http://localhost:9999/v1')
        payload = json.dumps({'choices': [{'message': {'content': 'docs: 测试'}}]}).encode()

        class Broken(io.BytesIO):
            def read(self, *args):
                raise http.client.IncompleteRead(self.getvalue(), 20)

        with patch.object(server.urllib.request, 'urlopen', return_value=Broken(payload)) as provider:
            self.assertEqual(server.ai_complete(config, 'test'), 'docs: 测试')
            self.assertEqual(provider.call_count, 1)
        with patch.object(server.urllib.request, 'urlopen', side_effect=[Broken(payload[:12]), io.BytesIO(payload)]) as provider:
            self.assertEqual(server.ai_complete(config, 'test'), 'docs: 测试')
            self.assertEqual(provider.call_count, 2)

    def test_unconfigured_ai_uses_selected_agent_and_preserves_custom_api(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            server, 'AI_CONFIG', Path(directory) / 'ai.json'
        ):
            self.assertEqual(server.ai_config()['mode'], 'agent')
            with patch.object(server, 'agent_complete', return_value='docs: 测试') as complete:
                self.assertEqual(server.ai_complete({**server.ai_config(), 'followSource': 'claude'}, 'test'), 'docs: 测试')
                complete.assert_called_once_with('test', 'claude')
            server.AI_CONFIG.write_text(json.dumps(dict(server.AI_DEFAULT, api_key='existing')), encoding='utf-8')
            self.assertEqual(server.ai_config()['mode'], 'api')
            server.AI_CONFIG.write_text(json.dumps(dict(server.AI_DEFAULT, base_url='http://localhost:1234/v1')), encoding='utf-8')
            self.assertEqual(server.ai_config()['mode'], 'api')
            server.save_ai_config(server.validate_ai_config({**server.AI_DEFAULT, 'mode': 'agent'}))
            self.assertEqual(server.ai_config()['mode'], 'agent')

    def test_agent_generation_uses_foreground_and_stdin(self):
        def run(command, **kwargs):
            self.assertIn('read-only', command)
            self.assertIn('test diff', kwargs['input'])
            self.assertNotIn('test diff', command)
            Path(command[command.index('-o') + 1]).write_text('docs: 测试', encoding='utf-8')
            return subprocess.CompletedProcess(command, 0, 'diagnostics', '')

        with patch.object(server, 'foreground_agent', return_value='codex'), patch.object(
            server, 'agent_executable', return_value='/fake/codex'
        ), patch.object(server, 'codex_model_options', return_value=[]), patch.object(
            server.subprocess, 'run', side_effect=run
        ):
            self.assertEqual(server.agent_complete('test diff'), 'docs: 测试')

    def test_claude_gateway_uses_nonstreaming_request(self):
        gateway = {'protocol': 'anthropic', 'base_url': 'https://gateway.example.com/v1',
                   'model': 'selected-model', 'api_key': 'gateway-token', 'auth_scheme': 'bearer'}

        response = io.BytesIO(json.dumps({'content': [{'type': 'text', 'text': 'docs: 测试'}]}).encode())
        with patch.object(server, 'agent_executable', return_value='/fake/claude'), patch.object(
            server, 'claude_gateway_config', return_value=gateway
        ), patch.object(server.subprocess, 'run') as cli, patch.object(
            server.urllib.request, 'urlopen', return_value=response
        ) as provider:
            self.assertEqual(server.agent_complete('test diff', 'claude'), 'docs: 测试')
            cli.assert_not_called()
            request = provider.call_args.args[0]
            self.assertEqual(request.full_url, 'https://gateway.example.com/v1/messages')
            self.assertEqual(request.get_header('Authorization'), 'Bearer gateway-token')
            self.assertEqual(json.loads(request.data)['model'], 'selected-model')

    def test_dsh_inherits_custom_provider_patch_and_active_model(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(server, 'DSH_HOME', Path(directory)), patch.object(
            server, 'active_dsh_project', return_value={'session': 'session-00000000-0000-0000-0000-000000000001'}
        ):
            desktop = Path(directory) / 'profiles' / 'desktop'
            desktop.mkdir(parents=True)
            (desktop / 'cordis.patch.yml').write_text(
                '- id: agent-default-model\n  config:\n    provider: deepseek-account\n'
                '- id: llm-pi-ai\n  config:\n    providers:\n      custom:\n        baseURL: https://gateway.example/v1\n'
                '- id: ui-chat\n  config:\n    enabled: false\n', encoding='utf-8')
            sessions = Path(directory) / 'storages' / 'session_projcache' / 'sessions'
            sessions.mkdir(parents=True)
            (sessions / 'session-00000000-0000-0000-0000-000000000001.json').write_text(json.dumps({
                'record': {'rows': {'modelSelection': {'val': {'pending': None, 'lastUsed': {'provider': 'custom', 'model': 'selected-model'}}}}}
            }))
            overlay = server.dsh_model_patch()
            self.assertIn('baseURL: https://gateway.example/v1', overlay)
            self.assertIn('provider: "custom"', overlay)
            self.assertIn('model: "selected-model"', overlay)
            self.assertNotIn('ui-chat', overlay)

    def test_codex_uses_active_thread_provider_and_model(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(server, 'CODEX_HOME', Path(directory)), patch.object(
            server, 'active_codex_project', return_value={'session': 'thread'}
        ):
            with server.closing(server.sqlite3.connect(str(Path(directory) / 'state_5.sqlite'))) as db:
                db.execute('CREATE TABLE threads (id TEXT, model_provider TEXT, model TEXT)')
                db.execute('INSERT INTO threads VALUES (?, ?, ?)', ('thread', 'custom', 'selected-model'))
                db.commit()
            self.assertEqual(server.codex_model_options(), ['-c', 'model_provider="custom"', '--model', 'selected-model'])

    def test_claude_official_mode_keeps_cli_environment(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            server, 'claude_app_data', return_value=Path(directory)
        ):
            desktop = Path(directory) / 'Claude'
            desktop.mkdir()
            (desktop / 'claude_desktop_config.json').write_text(json.dumps({'deploymentMode': '1p'}))
            self.assertIsNone(server.claude_gateway_config())

    def test_claude_gateway_uses_applied_credentials_and_current_model(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            server, 'claude_app_data', return_value=Path(directory)
        ), patch.object(server, 'active_claude_project', return_value={'model': 'current-model'}):
            desktop = Path(directory) / 'Claude'
            desktop.mkdir()
            (desktop / 'claude_desktop_config.json').write_text(json.dumps({'deploymentMode': '3p'}))
            library = Path(directory) / 'Claude-3p' / 'configLibrary'
            library.mkdir(parents=True)
            (library / '_meta.json').write_text(json.dumps({'appliedId': 'selected'}))
            profile = {'inferenceProvider': 'gateway', 'inferenceGatewayBaseUrl': 'https://gateway.example.com',
                       'inferenceGatewayApiKey': 'gateway-key', 'inferenceModels': [{'name': 'default-model'}, {'name': 'current-model'}]}
            for scheme in ('x-api-key', 'bearer'):
                profile['inferenceGatewayAuthScheme'] = scheme
                (library / 'selected.json').write_text(json.dumps(profile))
                gateway = server.claude_gateway_config()
                self.assertEqual(gateway, {'protocol': 'anthropic', 'base_url': 'https://gateway.example.com/v1',
                                           'model': 'current-model', 'api_key': 'gateway-key', 'auth_scheme': scheme})

    def test_api_config_utf8_and_validation(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            server, 'AI_CONFIG', Path(directory) / 'ai.json'
        ):
            config = server.validate_ai_config({
                'protocol': 'openai', 'base_url': 'https://example.com/v1/',
                'model': '测试模型', 'api_key': '',
            })
            server.save_ai_config(config)
            self.assertEqual(server.ai_config(), config)
            with self.assertRaises(ValueError):
                server.validate_ai_config(dict(config, base_url='https://example.com:99999/v1'))
            with self.assertRaises(ValueError):
                server.validate_ai_config([])


PLAN_TEXT = """【平台公共】
1. Story编码：ptgg-2026120101
2. Story名称：V1.347.0供应链管理看板
3. 前端服务：pc-admin-data-screen
4. 前端依赖包：
5. 后端服务：platform-service、platform-web
6. 后端依赖包：
7. release分支：release-2.477.0

【企业管理-行程报表】
1. Story编码：xxbb-2026120101
2. Story名称：V1.347.0供应链管理看板
3. 前端服务：
4. 前端依赖包：
5. 后端服务：bi-service
6. 后端依赖包：
7. release分支：release-1.114.0
"""


class ProjectImport(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='git-panel-project-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.work = self.root / 'work'
        self.work.mkdir()

    def clone(self, name, branch, folder=None):
        """A clone on main whose remote gains `branch` only after the clone."""
        origin = self.root / 'remotes' / (name + '.git')
        origin.mkdir(parents=True)
        server.git(origin, 'init', '--bare', '--initial-branch=main')
        repo = self.work / (folder or name)
        repo.mkdir()
        server.git(repo, 'init', '--initial-branch=main')
        for key, value in (('user.name', 'test'), ('user.email', 't@example.com'), ('commit.gpgsign', 'false')):
            server.git(repo, 'config', key, value)
        (repo / 'a.txt').write_text('a')
        server.git(repo, 'add', '-A')
        server.git(repo, 'commit', '-m', 'init')
        server.git(repo, 'remote', 'add', 'origin', str(origin))
        server.git(repo, 'push', '-u', 'origin', 'main')
        server.git(origin, 'branch', branch, 'main')
        return repo

    def listing(self, kind='all', switch=True):
        plan = {**server.parse_project({'input': PLAN_TEXT}), 'kind': kind}
        return server.project_listing({'project': None, 'all': True}, plan, roots=[str(self.work)],
                                      refresh=True, switch=switch, with_snapshot=True)

    def test_parses_text_and_wiki_markup(self):
        plan = server.parse_project({'input': PLAN_TEXT})
        self.assertEqual(plan['title'], 'V1.347.0供应链管理看板')
        self.assertEqual([(g['module'], g['code'], g['branch'], [(s['name'], s['kind']) for s in g['services']])
                          for g in plan['groups']], [
            ('平台公共', 'ptgg-2026120101', 'release-2.477.0',
             [('pc-admin-data-screen', 'frontend'), ('platform-service', 'backend'), ('platform-web', 'backend')]),
            ('企业管理-行程报表', 'xxbb-2026120101', 'release-1.114.0', [('bi-service', 'backend')])])
        markup = ''.join('<p>%s</p>' % line if line.startswith('【') else
                         '<li>%s</li>' % line[3:].replace('：', '：<span style="color:red">') + '</span>'
                         for line in PLAN_TEXT.splitlines() if line)
        self.assertEqual(server.parse_project_text(server.html_text(markup)), plan['groups'])
        with self.assertRaisesRegex(ValueError, '没有识别到服务'):
            server.parse_project({'input': '随便一段文字'})

    def test_struck_through_services_are_skipped(self):
        markup = (
            '<p>【OTA-机票】</p>'
            '<p>1. Story编码：otaflight-2026102302</p>'
            '<p>2. Story名称：V1.336.0旅途管家机票后端服务架构优化(一期)</p>'
            '<p>3. 前端服务：</p>'
            '<p>4. 前端依赖包：</p>'
            '<p>5. 后端服务：flight-domestic-search-sub、<s>flight-order-sub</s>、flight-providers-sub</p>'
            '<p>6. 后端依赖包：<span style="text-decoration: line-through;">domestic-fbp-api、intl-fbp-api</span></p>'
            '<p>7. release分支：<del>release-1.260.0</del>release-1.271.0</p>'
        )
        groups = server.parse_project_text(server.html_text(markup))
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]['branch'], 'release-1.271.0')
        self.assertEqual([s['name'] for s in groups[0]['services']],
                         ['flight-domestic-search-sub', 'flight-providers-sub'])
        self.assertEqual(server.html_text('<p>a<strike>b</strike>c<span style="text-decoration:line-through">d</span>e</p>').strip(), 'ace')
        self.assertEqual(server.html_text('<p><img style="text-decoration:line-through" src="x.png">ok</p>').strip(), 'ok')

    def test_lists_matches_and_switches_branches(self):
        front = self.clone('pc-admin-data-screen', 'release-2.477.0')
        renamed = self.clone('platform-service', 'release-2.477.0', folder='my-platform')
        dirty = self.clone('platform-web', 'release-2.477.0')
        absent = self.clone('bi-service', 'release-other')
        self.clone('unrelated', 'release-2.477.0')
        (dirty / 'a.txt').write_text('changed')
        (renamed / 'untracked.txt').write_text('keep')
        result = self.listing()
        repos = result['context']['plan']['repos']
        self.assertEqual(set(repos), {str(p) for p in (front, renamed, dirty, absent)})
        self.assertEqual({r['path'] for r in result['repos']}, set(repos))
        branches = {r['path']: r['branch'] for r in result['repos']}
        self.assertEqual([branches[str(p)] for p in (front, renamed, dirty, absent)],
                         ['release-2.477.0', 'release-2.477.0', 'release-2.477.0', 'main'])
        # Changes of tracked files are stashed automatically before the switch.
        self.assertTrue(repos[str(dirty)]['stashed'])
        self.assertNotIn('error', repos[str(dirty)])
        self.assertEqual((dirty / 'a.txt').read_text(), 'a')
        self.assertEqual((renamed / 'untracked.txt').read_text(), 'keep')
        stashes = server.stash_list(str(dirty))
        self.assertEqual(len(stashes), 1)
        self.assertIn('自动储藏', stashes[0]['message'])
        self.assertIn('都没有', repos[str(absent)]['error'])
        self.assertEqual(server.repo_summary(str(front))['upstream'], 'origin/release-2.477.0')
        self.assertFalse(self.listing()['context']['plan']['repos'][str(front)]['switched'])

    def test_auto_stash_is_restored_when_the_switch_fails(self):
        repo = self.clone('pc-demo', 'release-2')
        # The release branch tracks new.txt, while a local untracked new.txt is in the way.
        server.git(repo, 'switch', '-c', 'tmp')
        (repo / 'new.txt').write_text('from release')
        server.git(repo, 'add', '-A')
        server.git(repo, 'commit', '-m', 'add new.txt')
        server.git(repo, 'push', 'origin', 'tmp:release-2')
        server.git(repo, 'switch', 'main')
        server.git(repo, 'branch', '-D', 'tmp')
        (repo / 'new.txt').write_text('untracked local')
        (repo / 'a.txt').write_text('staged')
        server.git(repo, 'add', 'a.txt')
        (repo / 'a.txt').write_text('changed')
        with self.assertRaisesRegex(ValueError, 'new.txt'):
            server.switch_to_release(str(repo), ['release-2'])
        self.assertEqual(server.repo_summary(str(repo))['branch'], 'main')
        self.assertEqual((repo / 'a.txt').read_text(), 'changed')
        self.assertEqual(server.git(repo, 'show', ':a.txt'), 'staged')
        self.assertEqual(server.stash_list(str(repo)), [])

    def test_kind_filter_missing_and_refresh_do_not_switch(self):
        front = self.clone('pc-admin-data-screen', 'release-2.477.0')
        plan = self.listing('frontend', switch=False)['context']['plan']
        self.assertEqual((list(plan['repos']), plan['missing']), ([str(front)], []))
        self.assertEqual(server.repo_summary(str(front))['branch'], 'main')
        plan = self.listing('backend')['context']['plan']
        self.assertEqual((plan['repos'], plan['missing']), ({}, ['platform-service', 'platform-web', 'bi-service']))

    def test_pc_prefix_may_be_missing_locally(self):
        front = self.clone('admin-data-screen', 'release-2.477.0')
        plan = self.listing('frontend')['context']['plan']
        self.assertEqual((list(plan['repos']), plan['missing']), ([str(front)], []))
        self.assertEqual(server.repo_summary(str(front))['branch'], 'release-2.477.0')
        # An exact folder, or a service of that very name, takes precedence.
        exact = self.clone('pc-admin-data-screen', 'release-2.477.0')
        paths = [str(front), str(exact)]
        self.assertEqual(server.match_project_repos(paths, {'pc-admin-data-screen': {}}), {str(exact): 'pc-admin-data-screen'})
        self.assertEqual(server.match_project_repos(paths[:1], {'pc-admin-data-screen': {}, 'admin-data-screen': {}}),
                         {str(front): 'admin-data-screen'})

    def test_conflicting_branches_are_not_guessed(self):
        repo = self.clone('bi-service', 'release-1')
        with self.assertRaisesRegex(ValueError, '多个分支'):
            server.switch_to_release(str(repo), ['release-1', 'release-2'])

    def test_wiki_link_login_and_redirect(self):
        seen = []
        body = json.dumps({'title': '页面', 'body': {'view': {'value': '<p>' + PLAN_TEXT.replace('\n', '</p><p>') + '</p>'}}}).encode()

        class Wiki(server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append((self.path, self.headers.get('Authorization')))
                if self.path.startswith('/moved'):
                    self.send_response(302)
                    self.send_header('Location', '/rest/api/content/9?expand=body.view')
                    self.end_headers()
                    return
                ok = self.headers.get('Authorization') == 'Bearer token'
                self.send_response(200 if ok else 403)
                self.end_headers()
                if ok:
                    self.wfile.write(body)

        wiki = server.ThreadingHTTPServer(('127.0.0.1', 0), Wiki)
        self.addCleanup(wiki.server_close)
        self.addCleanup(wiki.shutdown)
        server.threading.Thread(target=wiki.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{wiki.server_port}'
        link = base + '/pages/viewpage.action?pageId=66521296'
        with patch.object(server, 'WIKI_CONFIG', self.root / 'conf' / 'wiki.json'):
            with self.assertRaisesRegex(ValueError, '需要登录'):
                server.parse_project({'input': link})
            with self.assertRaisesRegex(ValueError, '无效或没有权限'):
                server.parse_project({'input': link, 'login': {'username': 'u', 'secret': 'bad'}})
            self.assertFalse(server.WIKI_CONFIG.exists())
            plan = server.parse_project({'input': link, 'login': {'username': '', 'secret': 'token'}})
            self.assertEqual(len(plan['groups']), 2)
            self.assertEqual(seen[-1][0], '/rest/api/content/66521296?expand=body.view')
            if os.name != 'nt':
                self.assertEqual(server.WIKI_CONFIG.stat().st_mode & 0o777, 0o600)
            self.assertEqual(server.parse_project({'input': link}), plan)
            with self.assertRaises(ValueError):
                server.parse_project({'input': base + '/moved'})
            self.assertEqual([auth for _, auth in seen[-2:]], ['Bearer token', None])

    def test_wiki_form_sign_in_saves_session(self):
        seen = []
        body = json.dumps({'title': '发布计划', 'body': {'view': {'value': '<p>' + PLAN_TEXT.replace('\n', '</p><p>') + '</p>'}}}).encode()

        class Wiki(server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append(('GET', self.path, self.headers.get('Cookie')))
                ok = (self.path == '/rest/api/content/66521296?expand=body.view'
                      and self.headers.get('Cookie') == 'JSESSIONID=good-session')
                self.send_response(200 if ok else 404)
                self.send_header('Content-Type', 'application/json' if ok else 'text/html')
                self.end_headers()
                self.wfile.write(body if ok else b'{"statusCode":404}')

            def do_POST(self):
                size = int(self.headers.get('Content-Length', 0))
                form = urllib.parse.parse_qs(self.rfile.read(size).decode())
                seen.append(('POST', self.path, form.get('os_username'), form.get('os_password')))
                if (self.path == '/dologin.action' and form.get('os_username') == ['alice']
                        and form.get('os_password') == ['s3cret']):
                    self.send_response(302)
                    self.send_header('Set-Cookie', 'JSESSIONID=good-session; Path=/; HttpOnly')
                    self.send_header('Location', '/')
                    self.end_headers()
                else:
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'<form name="loginform"></form>')

        wiki = server.ThreadingHTTPServer(('127.0.0.1', 0), Wiki)
        self.addCleanup(wiki.server_close)
        self.addCleanup(wiki.shutdown)
        server.threading.Thread(target=wiki.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{wiki.server_port}'
        link = base + '/pages/viewpage.action?pageId=66521296'
        with patch.object(server, 'WIKI_CONFIG', self.root / 'conf' / 'wiki.json'):
            # Basic auth is refused, so the account signs in through the Confluence login form.
            with self.assertRaisesRegex(ValueError, '无效或没有权限'):
                server.parse_project({'input': link, 'login': {'username': 'alice', 'secret': 'wrong'}})
            self.assertFalse(server.WIKI_CONFIG.exists())
            plan = server.parse_project({'input': link, 'login': {'username': 'alice', 'secret': 's3cret'}})
            self.assertEqual(len(plan['groups']), 2)
            saved = json.loads(server.WIKI_CONFIG.read_text(encoding='utf-8'))[base]
            self.assertEqual(saved, {'username': 'alice', 'secret': 's3cret', 'cookie': 'JSESSIONID=good-session'})
            self.assertEqual([s[1] for s in seen if s[0] == 'POST'], ['/dologin.action'] * 2)
            # 授权 and later imports reuse the saved session instead of signing in again.
            seen.clear()
            self.assertEqual(server.action({'op': 'wiki_auth', 'input': link}), {'title': '发布计划', 'origin': base})
            self.assertEqual(server.parse_project({'input': link}), plan)
            self.assertEqual(seen, [('GET', '/rest/api/content/66521296?expand=body.view', 'JSESSIONID=good-session')] * 2)
            # An expired session falls back to the login form and saves the refreshed cookie.
            server.WIKI_CONFIG.write_text(json.dumps({base: {**saved, 'cookie': 'JSESSIONID=expired'}}), encoding='utf-8')
            self.assertEqual(server.parse_project({'input': link}), plan)
            self.assertEqual(json.loads(server.WIKI_CONFIG.read_text(encoding='utf-8'))[base]['cookie'], 'JSESSIONID=good-session')

    def test_wiki_browser_cookie_decryption(self):
        key = bytes.fromhex('00112233445566778899aabbccddeeff')
        # openssl enc -aes-128-cbc (IV = 16 spaces) over sha256('127.0.0.1') + 'JSESSIONID=enc-ok'
        hashed = bytes.fromhex('e48f86c43b69d23a87322629a28543c2b2573c92a2569d7da690384eca19745d'
                               '8b2746a176b9a0ff841b13a48ced6e165f88ee01a834966d6d183c91db7a825a')
        plain = bytes.fromhex('0ce9f78c920422dce15a758ac84ca2ee')  # 'dark' without the host hash
        with patch.object(server, 'IS_WINDOWS', False):
            self.assertEqual(server.chromium_cookie_value(b'v10' + hashed, '127.0.0.1', key), 'JSESSIONID=enc-ok')
            self.assertEqual(server.chromium_cookie_value(b'v10' + plain, '127.0.0.1', key), 'dark')
            self.assertIsNone(server.chromium_cookie_value(b'v10' + b'\x00' * 16, '127.0.0.1', key))
            self.assertIsNone(server.chromium_cookie_value(b'v20' + b'\x00' * 32, '127.0.0.1', key))
            self.assertEqual(server.chromium_cookie_value(b'', '127.0.0.1', key), '')

    def test_wiki_browser_authorization(self):
        key = bytes.fromhex('00112233445566778899aabbccddeeff')
        body = json.dumps({'title': '发布计划', 'body': {'view': {'value': '<p>' + PLAN_TEXT.replace('\n', '</p><p>') + '</p>'}}}).encode()
        now = (time.time() + server.CHROMIUM_EPOCH) * 1_000_000

        def profile(name, rows):
            folder = self.root / name
            folder.mkdir()
            db = sqlite3.connect(folder / 'Cookies')
            db.execute('CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, '
                       'has_expires INTEGER, expires_utc INTEGER)')
            db.executemany('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?)', rows)
            db.commit()
            db.close()
            return folder

        chrome = profile('chrome', [
            ('127.0.0.1', 'JSESSIONID', 'good-session', b'', 0, 0),
            ('127.0.0.1', 'theme', '', b'v10' + bytes.fromhex('0ce9f78c920422dce15a758ac84ca2ee'), 0, 0),
            ('.example.com', 'other', 'ignored', b'', 0, 0),
            ('127.0.0.1', 'stale', 'expired', b'', 1, now - 10 * 1_000_000),
        ])
        encrypted = profile('encrypted', [
            ('127.0.0.1', 'JSESSIONID', '', b'v10' + bytes.fromhex('0ce9f78c920422dce15a758ac84ca2ee'), 0, 0)])
        firefox = self.root / 'firefox'
        firefox.mkdir()
        db = sqlite3.connect(firefox / 'cookies.sqlite')
        db.execute('CREATE TABLE moz_cookies (host TEXT, name TEXT, value TEXT, expiry INTEGER)')
        db.execute("INSERT INTO moz_cookies VALUES ('127.0.0.1', 'JSESSIONID', 'ff-session', 0)")
        db.commit()
        db.close()

        class Wiki(server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                cookie = self.headers.get('Cookie') or ''
                ok = self.path.startswith('/rest/api/content/66521296') and 'JSESSIONID=good-session' in cookie
                self.send_response(200 if ok else 404)
                self.send_header('Content-Type', 'application/json' if ok else 'text/html')
                self.end_headers()
                self.wfile.write(body if ok else b'{"statusCode":404}')

        wiki = server.ThreadingHTTPServer(('127.0.0.1', 0), Wiki)
        self.addCleanup(wiki.server_close)
        self.addCleanup(wiki.shutdown)
        server.threading.Thread(target=wiki.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{wiki.server_port}'
        link = base + '/pages/viewpage.action?pageId=66521296'
        with patch.object(server, 'WIKI_CONFIG', self.root / 'conf' / 'wiki.json'), \
                patch.object(server, 'chromium_profiles', lambda: [('Chrome', chrome, 'Chrome Safe Storage', 'Chrome')]), \
                patch.object(server, 'firefox_profiles', lambda: []), \
                patch.object(server, 'browser_key', lambda service, account: key):
            result = server.action({'op': 'wiki_auth', 'input': link, 'browser': True})
            self.assertEqual(result, {'title': '发布计划', 'origin': base})
            saved = json.loads(server.WIKI_CONFIG.read_text(encoding='utf-8'))[base]
            self.assertEqual(saved, {'cookie': 'JSESSIONID=good-session; theme=dark'})
            # Imports reuse the saved browser session; no account or password is involved.
            self.assertEqual(len(server.parse_project({'input': link})['groups']), 2)
            # Cookies that cannot be decrypted (denied keychain, App-Bound Encryption) are reported.
            with patch.object(server, 'chromium_profiles', lambda: [('Chrome', encrypted, 'Chrome Safe Storage', 'Chrome')]), \
                    patch.object(server, 'browser_key', lambda service, account: None):
                with self.assertRaisesRegex(ValueError, '无法读取浏览器'):
                    server.action({'op': 'wiki_auth', 'input': link, 'browser': True})
            # Firefox cookies are read as plain text.
            with patch.object(server, 'chromium_profiles', lambda: []), \
                    patch.object(server, 'firefox_profiles', lambda: [firefox / 'cookies.sqlite']):
                self.assertEqual(server.browser_wiki_cookies(base), ([('Firefox', 'JSESSIONID=ff-session')], False))
            # Without any browser session the wiki opens in the browser and the dialog waits.
            with patch.object(server, 'chromium_profiles', lambda: []), patch.object(server, 'webbrowser') as browser:
                browser.open.return_value = True
                self.assertEqual(server.action({'op': 'wiki_auth', 'input': link, 'browser': True, 'open': True}),
                                 {'waiting': True})
                browser.open.assert_called_once_with(link, new=2)
                self.assertEqual(server.action({'op': 'wiki_auth', 'input': link, 'browser': True}), {'waiting': True})

    def test_malformed_saved_wiki_logins_are_ignored(self):
        with patch.object(server, 'WIKI_CONFIG', self.root / 'conf' / 'wiki.json'):
            server.WIKI_CONFIG.parent.mkdir(parents=True)
            server.WIKI_CONFIG.write_text(json.dumps({
                'http://wiki': 'oops',
                'http://other': {'username': 'u', 'secret': 1},
                'http://good': {'username': 'u', 'secret': 'p'},
            }), encoding='utf-8')
            self.assertEqual(server.wiki_logins(), {'http://good': {'username': 'u', 'secret': 'p'}})


class WorkBuddyFollow(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='git-panel-workbuddy-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.home = self.root / 'workbuddy-ai'
        self.home.mkdir()
        self.project = self.root / 'my-project'
        self.project.mkdir()
        self.other = self.root / 'other-project'
        self.other.mkdir()

    def write_db(self, rows, home=None):
        db = sqlite3.connect((home or self.home) / 'workbuddy.db')
        db.execute('CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT, user_id TEXT, title TEXT, custom_title TEXT, '
                   'status TEXT, created_at INTEGER, updated_at INTEGER, last_activity_at INTEGER, deleted_at INTEGER, '
                   'is_playground INTEGER)')
        db.executemany('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)', rows)
        db.commit()
        db.close()

    def write_session_log(self, conversations, name='000003.log'):
        """A LevelDB log as Chromium writes it for sessionStorage: map-<id>-<key> -> UTF-16LE JSON."""
        folder = self.home / 'app' / 'session' / 'Session Storage'
        folder.mkdir(parents=True, exist_ok=True)
        records, seq = bytearray(), 1
        for map_id, conversation in conversations:
            key = f'map-{map_id}-workbuddy:daemon-recovery-conversation'.encode()
            value = json.dumps({'account': '["u","","personal"]', 'entry': '/conversation/' + conversation}).encode('utf-16-le')
            def varint(number):
                out = bytearray()
                while True:
                    byte, number = number & 0x7f, number >> 7
                    out.append(byte | (0x80 if number else 0))
                    if not number:
                        return bytes(out)
            batch = bytearray(struct.pack('<QI', seq, 1))
            batch += b'\x01' + varint(len(key)) + key + varint(len(value)) + value
            seq += 1
            records += struct.pack('<IHB', 0, len(batch), 1) + batch
        (folder / name).write_bytes(bytes(records))

    def write_daemon_log(self, entries, mode='w', home=None):
        """Lines WorkBuddy's daemon appends when the window switches conversation."""
        folder = (home or self.home) / 'logs'
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / 'daemon.log'
        lines = []
        for stamp, conversation in entries:
            lines.append(json.dumps({
                'timestamp': stamp, 'level': 'info', 'scope': 'daemon-server:window',
                'message': ['[TencentDocsDocumentService] foreground session changed',
                            {'previous': None, 'next': conversation}],
            }) + '\n')
        with path.open(mode, encoding='utf-8') as handle:
            handle.write(''.join(lines))
        return path

    def test_follows_the_switch_logged_by_the_daemon(self):
        self.write_db([
            ('11111111-1111-1111-1111-111111111111', str(self.project), 'u', '', '', 'working', 300, 300, None, 0),
            ('22222222-2222-2222-2222-222222222222', str(self.other), 'u', '', '', 'completed', 100, 100, None, 0),
        ])
        with patch.object(server, 'workbuddy_homes', lambda: [self.home]):
            self.assertEqual(server.active_workbuddy_project()['session'], '11111111-1111-1111-1111-111111111111')
            # No sessionStorage is written at all: the daemon log line alone drives the switch.
            self.write_daemon_log([('2026-12-25T03:00:00.000Z', '22222222-2222-2222-2222-222222222222')])
            self.assertEqual(server.workbuddy_log_session(), '22222222-2222-2222-2222-222222222222')
            context = server.active_workbuddy_project()
            self.assertEqual((context['project'], context['session']),
                             (str(self.other.resolve()), '22222222-2222-2222-2222-222222222222'))
            # Only the appended lines are read: switching back follows at once.
            self.write_daemon_log([('2026-12-25T03:00:05.000Z', '11111111-1111-1111-1111-111111111111')], mode='a')
            self.assertEqual(server.active_workbuddy_project()['project'], str(self.project.resolve()))
            # A rotated (shorter) log is read again from its end.
            self.write_daemon_log([('2026-12-25T03:00:09.000Z', '22222222-2222-2222-2222-222222222222')])
            self.assertEqual(server.workbuddy_log_session(), '22222222-2222-2222-2222-222222222222')
            # Leaving the conversation view (next: null) falls back to the stored/active session.
            self.write_daemon_log([('2026-12-25T03:00:10.000Z', None)])
            self.assertIsNone(server.workbuddy_log_session())
            self.assertEqual(server.active_workbuddy_project()['session'], '11111111-1111-1111-1111-111111111111')

    def test_follows_the_selected_conversation_before_any_activity(self):
        self.write_db([
            ('11111111-1111-1111-1111-111111111111', str(self.project), 'u', '', '', 'working', 300, 300, None, 0),
            ('22222222-2222-2222-2222-222222222222', str(self.other), 'u', '', '', 'completed', 100, 100, None, 0),
        ])
        with patch.object(server, 'workbuddy_homes', lambda: [self.home]):
            # The sessions table still has s-git as the working one ...
            self.assertEqual(server.active_workbuddy_project()['session'], '11111111-1111-1111-1111-111111111111')
            # ... but the window now shows another conversation: follow it at once, no chat needed.
            self.write_session_log([(2, '22222222-2222-2222-2222-222222222222')])
            self.assertEqual(server.workbuddy_current_session(), '22222222-2222-2222-2222-222222222222')
            context = server.active_workbuddy_project()
            self.assertEqual((context['project'], context['session']), (str(self.other.resolve()), '22222222-2222-2222-2222-222222222222'))
            # Selecting back updates the stored conversation in place.
            self.write_session_log([(2, '22222222-2222-2222-2222-222222222222'), (2, '11111111-1111-1111-1111-111111111111')])
            self.assertEqual(server.workbuddy_current_session(), '11111111-1111-1111-1111-111111111111')
            self.assertEqual(server.active_workbuddy_project()['project'], str(self.project.resolve()))
            # A conversation that no longer exists falls back to the working session.
            self.write_session_log([(2, '33333333-3333-3333-3333-333333333333')])
            self.assertEqual(server.active_workbuddy_project()['session'], '11111111-1111-1111-1111-111111111111')

    def test_follows_the_active_workbuddy_session(self):
        self.write_db([
            ('s-old', str(self.other), 'u', '', '', 'completed', 100, 100, None, 0),
            ('s-work', str(self.project), 'u', '', '', 'working', 200, 200, None, 0),
            ('s-deleted', str(self.other), 'u', '', '', 'working', 900, 900, None, 1),
        ])
        with patch.object(server, 'workbuddy_homes', lambda: [self.home]):
            context = server.action({'op': 'context', 'followSource': 'workbuddy'})
            self.assertEqual(context['project'], str(self.project.resolve()))
            self.assertEqual(context['name'], 'my-project')
            self.assertEqual(context['source'], 'WorkBuddy')
            self.assertEqual(context['session'], 's-work')
        with patch.object(server, 'workbuddy_homes', lambda: [self.root / 'missing']):
            self.assertEqual(server.active_workbuddy_project(),
                             {'project': None, 'source': 'WorkBuddy', 'reason': 'unavailable'})
        empty = self.root / 'empty'
        empty.mkdir()
        self.write_db([], home=empty)
        with patch.object(server, 'workbuddy_homes', lambda: [empty]):
            self.assertEqual(server.active_workbuddy_project(),
                             {'project': None, 'source': 'WorkBuddy', 'reason': 'no-session'})


class RecentProjects(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='git-panel-recent-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.project = self.root / 'recent-project'
        self.project.mkdir()
        self.repo = self.project / 'repo'
        self.repo.mkdir()
        server.git(self.repo, 'init', '--initial-branch=main')
        for key, value in (('user.name', 'test'), ('user.email', 't@example.com'), ('commit.gpgsign', 'false')):
            server.git(self.repo, 'config', key, value)
        (self.repo / 'a.txt').write_text('a')
        server.git(self.repo, 'add', '-A')
        server.git(self.repo, 'commit', '-m', 'init')
        self.agent = self.root / 'agent-project'
        self.agent.mkdir()

    def agent_context(self):
        return {'project': str(self.agent), 'name': 'agent-project', 'source': 'Claude'}

    def test_recent_project_lists_its_repositories(self):
        with patch.object(server, 'active_claude_project', return_value=self.agent_context()):
            followed = server.action({'op': 'repos', 'followSource': 'claude', 'withSnapshot': True})
            recent = server.action({'op': 'repos', 'followSource': 'claude', 'recentProject': str(self.project),
                                    'withSnapshot': True})
        self.assertEqual(followed['context']['project'], str(self.agent))
        self.assertEqual(recent['context']['project'], str(self.project))
        self.assertEqual(recent['context']['source'], '最近打开')
        self.assertEqual([r['path'] for r in recent['repos']], [str(self.repo)])
        with self.assertRaisesRegex(ValueError, '最近打开的项目不存在'):
            server.action({'op': 'repos', 'recentProject': str(self.root / 'missing')})
        with self.assertRaisesRegex(ValueError, '最近打开的项目不存在'):
            server.action({'op': 'repos', 'recentProject': 'relative/path'})

    def test_writes_use_the_recent_project(self):
        server.action({'op': 'repos', 'recentProject': str(self.project), 'withSnapshot': True})
        (self.repo / 'a.txt').write_text('changed')
        with patch.object(server, 'active_claude_project', return_value=self.agent_context()):
            # The agent is on another project, but the recent project is the one on screen.
            server.action({'op': 'stage', 'followSource': 'claude', 'repo': str(self.repo),
                           'project': str(self.project), 'recentProject': str(self.project), 'paths': ['a.txt']})
            self.assertEqual(server.git(self.repo, 'diff', '--cached', '--name-only').strip(), 'a.txt')
            server.action({'op': 'unstage', 'followSource': 'claude', 'repo': str(self.repo),
                           'project': str(self.project), 'recentProject': str(self.project), 'paths': ['a.txt']})
            with self.assertRaisesRegex(ValueError, '当前项目已切换'):
                server.action({'op': 'stage', 'followSource': 'claude', 'repo': str(self.repo),
                               'project': str(self.project), 'paths': ['a.txt']})


if __name__ == '__main__':
    unittest.main()
