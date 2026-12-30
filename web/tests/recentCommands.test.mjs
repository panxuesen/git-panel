import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '../src/lib/recentCommands.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const mod = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
const { CommandTracker, forgetCommand, recentOptions, rememberCommand, MAX_RECENT } = mod

function feed(...chunks) {
  const tracker = new CommandTracker()
  const commands = []
  for (const chunk of chunks) commands.push(...tracker.feed(chunk))
  return commands
}

test('records a typed command on Enter and ignores blank lines', () => {
  assert.deepEqual(feed('git status\r'), ['git status'])
  assert.deepEqual(feed('\r', '  \r', 'ls -la\r'), ['ls -la'])
  assert.deepEqual(feed('echo hi\r\n'), ['echo hi'])
  assert.deepEqual(feed('  npm run dev  \r'), ['npm run dev'])
})

test('mirrors line editing keys before submitting', () => {
  assert.deepEqual(feed('git statu\x7f\x7f\x7fs\r'), ['git sts'])
  assert.deepEqual(feed('git status\x15npm test\r'), ['npm test'])
  assert.deepEqual(feed('git add src file\x17\r'), ['git add src'])
  assert.deepEqual(feed('rm -rf /tmp\x03ls\r'), ['ls'])
})

test('drops lines edited through shell recall or completion instead of guessing', () => {
  assert.deepEqual(feed('\x1b[A\r', 'git status\r'), ['git status'])
  assert.deepEqual(feed('git ch\t\r', 'git checkout main\r'), ['git checkout main'])
  assert.deepEqual(feed('git log\x1b[D\x1b[C\r', 'pwd\r'), ['pwd'])
  assert.deepEqual(feed('foo\x01\x0bbar\r', 'ls\r'), ['ls'])
})

test('ignores terminal replies and bracketed paste markers', () => {
  assert.deepEqual(feed('\x1b[1;1R\x1b[?62;c', 'git status\r'), ['git status'])
  assert.deepEqual(feed('\x1b]0;user@host\x07', 'pwd\r'), ['pwd'])
  assert.deepEqual(feed('\x1b]11;rgb:0000/0000/0000\x1b\\', 'pwd\r'), ['pwd'])
  assert.deepEqual(feed('\x1b[200~npm test\rgit pull\x1b[201~', '\r'), ['npm test', 'git pull'])
})

test('rememberCommand keeps per-repo recent lists deduplicated and most recent first', () => {
  const store = {}
  assert.equal(rememberCommand(store, '/repo/a', 'npm test'), true)
  assert.equal(rememberCommand(store, '/repo/a', 'git status'), true)
  assert.equal(rememberCommand(store, '/repo/a', 'npm test'), true)
  assert.equal(rememberCommand(store, '/repo/b', 'pwd'), true)
  assert.deepEqual(store['/repo/a'], ['npm test', 'git status'])
  assert.deepEqual(store['/repo/b'], ['pwd'])
  assert.equal(rememberCommand(store, '/repo/a', '   '), false)
  assert.equal(rememberCommand(store, '', 'pwd'), false)
  assert.equal(rememberCommand(store, '/repo/a', 'x'.repeat(501)), false)
  assert.deepEqual(store['/repo/a'], ['npm test', 'git status'])
})

test('rememberCommand caps the recent list', () => {
  const store = {}
  for (let i = 0; i < MAX_RECENT + 5; i++) rememberCommand(store, '/repo', 'cmd ' + i)
  assert.equal(store['/repo'].length, MAX_RECENT)
  assert.equal(store['/repo'][0], 'cmd ' + (MAX_RECENT + 4))
  assert.equal(store['/repo'].at(-1), 'cmd 5')
})

test('forgetCommand removes one command and drops empty repos', () => {
  const store = { '/repo': ['npm test', 'git status'] }
  assert.equal(forgetCommand(store, '/repo', 'missing'), false)
  assert.equal(forgetCommand(store, '/repo', 'npm test'), true)
  assert.deepEqual(store['/repo'], ['git status'])
  assert.equal(forgetCommand(store, '/repo', 'git status'), true)
  assert.equal('/repo' in store, false)
})

test('recentOptions hides commands already saved and preserves recent order', () => {
  const saved = [{ name: '启动', command: 'npm run dev' }, { name: '状态', command: 'git status' }]
  const recent = ['git status', 'npm test', 'npm run dev', 'pwd']
  assert.deepEqual(recentOptions(saved, recent), [
    { index: 1, command: 'npm test' },
    { index: 3, command: 'pwd' },
  ])
  assert.deepEqual(recentOptions([], recent).map(item => item.index), [0, 1, 2, 3])
})
