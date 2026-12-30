import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '../src/lib/links.ts'), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
})
const { findLinks, toHttpUrl, openHttpUrl } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

const texts = text => findLinks(text).map(link => link.text)

test('extracts URLs from vite output', () => {
  const output = [
    '  VITE v6.0.0  ready in 320 ms',
    '',
    '  ➜  Local:   http://localhost:5173/datascreen/',
    '  ➜  Network: http://192.168.1.23:5173/datascreen/',
    '  ➜  Network: use --host to expose',
    '  ➜  Vue DevTools: Open http://localhost:5173/datascreen/__devtools__/ as a separate window',
  ].join('\n')
  assert.deepEqual(texts(output), [
    'http://localhost:5173/datascreen/',
    'http://192.168.1.23:5173/datascreen/',
    'http://localhost:5173/datascreen/__devtools__/',
  ])
  assert.deepEqual(findLinks(output)[2], { text: 'http://localhost:5173/datascreen/__devtools__/', index: output.lastIndexOf('http://') })
})

test('trims trailing punctuation and keeps balanced brackets', () => {
  assert.deepEqual(texts('Open http://localhost:5173/.'), ['http://localhost:5173/'])
  assert.deepEqual(texts('(http://localhost:5173/)'), ['http://localhost:5173/'])
  assert.deepEqual(texts('see http://en.wikipedia.org/wiki/Foo_(bar), ok'), ['http://en.wikipedia.org/wiki/Foo_(bar)'])
  assert.deepEqual(texts('"http://example.com/a?b=1&c=2#frag"'), ['http://example.com/a?b=1&c=2#frag'])
  assert.deepEqual(texts("http://example.com/x'"), ['http://example.com/x'])
  assert.deepEqual(texts('http://example.com/x***'), ['http://example.com/x'])
  assert.deepEqual(texts('http://localhost:5173/datascreen/打开页面'), ['http://localhost:5173/datascreen/'])
  assert.deepEqual(texts('http://localhost:5173/datascreen/。下一句'), ['http://localhost:5173/datascreen/'])
  assert.deepEqual(texts('http://example.com/a_(b)_c))'), ['http://example.com/a_(b)_c'])
})

test('finds multiple URLs on one line with offsets', () => {
  const line = 'a http://a.test/x, b https://b.test/y.'
  assert.deepEqual(findLinks(line), [
    { text: 'http://a.test/x', index: 2 },
    { text: 'https://b.test/y', index: 21 },
  ])
})

test('supports query, fragment, IPv6 and uppercase schemes', () => {
  assert.deepEqual(texts('http://[::1]:5173/'), ['http://[::1]:5173/'])
  assert.deepEqual(texts('HTTP://LOCALHOST:5173/Path?A=1#Top'), ['HTTP://LOCALHOST:5173/Path?A=1#Top'])
  assert.deepEqual(texts('https://example.com:8443/p?q=1&r=2#sec'), ['https://example.com:8443/p?q=1&r=2#sec'])
  assert.deepEqual(texts('http://10.0.0.2:3000'), ['http://10.0.0.2:3000'])
})

test('rejects non-http schemes and malformed urls', () => {
  assert.deepEqual(texts('javascript:alert(1)'), [])
  assert.deepEqual(texts('file:///etc/passwd'), [])
  assert.deepEqual(texts('ftp://example.com/file.txt'), [])
  assert.deepEqual(texts('xhttp://localhost:5173/'), [])
  assert.deepEqual(texts('foo+https://example.com/'), [])
  assert.deepEqual(texts('http://'), [])
  assert.deepEqual(texts('https://   '), [])
  assert.deepEqual(texts(''), [])
})

test('toHttpUrl validates and normalizes', () => {
  assert.equal(toHttpUrl('http://localhost:5173'), 'http://localhost:5173/')
  assert.equal(toHttpUrl('https://Example.COM/Path?x=1#y'), 'https://example.com/Path?x=1#y')
  assert.equal(toHttpUrl('  http://example.com/  '), 'http://example.com/')
  assert.equal(toHttpUrl('http://[::1]:5173/'), 'http://[::1]:5173/')
  assert.equal(toHttpUrl('http://192.168.1.23:5173/datascreen/'), 'http://192.168.1.23:5173/datascreen/')
  assert.equal(toHttpUrl('javascript:alert(1)'), null)
  assert.equal(toHttpUrl('file:///etc/passwd'), null)
  assert.equal(toHttpUrl('ftp://example.com'), null)
  assert.equal(toHttpUrl('xhttp://localhost:5173/'), null)
  assert.equal(toHttpUrl('http://'), null)
  assert.equal(toHttpUrl('example.com'), null)
  assert.equal(toHttpUrl(''), null)
})

test('openHttpUrl opens validated urls in a new tab', () => {
  const calls = []
  globalThis.window = { open: (...args) => calls.push(args) }
  try {
    assert.equal(openHttpUrl('https://example.com'), true)
    assert.deepEqual(calls, [['https://example.com/', '_blank', 'noopener,noreferrer']])
    assert.equal(openHttpUrl('javascript:alert(1)'), false)
    assert.equal(openHttpUrl('file:///etc/passwd'), false)
    assert.equal(calls.length, 1)
  } finally {
    delete globalThis.window
  }
})
