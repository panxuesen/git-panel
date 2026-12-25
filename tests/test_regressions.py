"""Regression checks use only temporary repositories and local mock API responses."""
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch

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

    def op(self, name, **data):
        return server.local_action(name, str(self.repo), data)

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
                         ['release-2.477.0', 'release-2.477.0', 'main', 'main'])
        self.assertIn('未提交', repos[str(dirty)]['error'])
        self.assertIn('都没有', repos[str(absent)]['error'])
        self.assertEqual((dirty / 'a.txt').read_text(), 'changed')
        self.assertEqual(server.repo_summary(str(front))['upstream'], 'origin/release-2.477.0')
        self.assertFalse(self.listing()['context']['plan']['repos'][str(front)]['switched'])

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


if __name__ == '__main__':
    unittest.main()
