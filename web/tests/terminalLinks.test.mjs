import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const src = name => readFileSync(join(here, '../src/lib', name), 'utf8')
const compile = text => ts.transpileModule(text, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const dataUrl = js => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64')

const linksUrl = dataUrl(compile(src('links.ts')))
const providerUrl = dataUrl(compile(src('terminalLinks.ts')).replace('./links', linksUrl))
const { TerminalLinkProvider } = await import(providerUrl)

function row(text, isWrapped = false) {
  const cells = [...text].map(chars => ({ chars, width: 1 }))
  return {
    isWrapped,
    length: Math.max(cells.length, 20),
    getCell(x) {
      const cell = cells[x]
      return cell ? { getChars: () => cell.chars, getWidth: () => cell.width } : { getChars: () => ' ', getWidth: () => 1 }
    },
  }
}

function makeTerminal(rows, { selection = false } = {}) {
  const terminal = {
    selected: selection,
    hasSelection: () => terminal.selected,
    buffer: { active: { length: rows.length, getLine: y => rows[y] } },
  }
  return terminal
}

function provide(terminal, y) {
  let result
  new TerminalLinkProvider(terminal).provideLinks(y, links => { result = links })
  return result
}

test('provideLinks reads the 1-based buffer line', () => {
  const terminal = makeTerminal([
    row('  Local: http://localhost:5173/datascreen/'),
    row('  no links here'),
  ])
  const links = provide(terminal, 1)
  assert.ok(links, 'expected a link on buffer line 1')
  assert.equal(links.length, 1)
  assert.equal(links[0].text, 'http://localhost:5173/datascreen/')
  assert.deepEqual(links[0].range, { start: { x: 10, y: 1 }, end: { x: 42, y: 1 } })
  assert.deepEqual(links[0].decorations, { underline: true, pointerCursor: true })
  assert.equal(provide(terminal, 2), undefined)
})

test('provideLinks maps a link on the second buffer line to y 2', () => {
  const terminal = makeTerminal([
    row('  nothing to see'),
    row('  Network: http://192.168.1.23:5173/'),
  ])
  const links = provide(terminal, 2)
  assert.ok(links)
  assert.equal(links[0].text, 'http://192.168.1.23:5173/')
  assert.equal(links[0].range.start.y, 2)
  assert.equal(links[0].range.end.y, 2)
  assert.equal(links[0].range.start.x, 12)
  assert.equal(links[0].range.end.x, 36)
  assert.equal(provide(terminal, 1), undefined)
})

test('provideLinks merges wrapped rows into one cross-row link', () => {
  const url = 'http://192.168.1.23:3000/datascreen/really/long/path/continuation/page'
  const terminal = makeTerminal([
    row('  Network: ' + url.slice(0, 29)),
    row(url.slice(29), true),
    row('  done'),
  ])
  for (const y of [1, 2]) {
    const links = provide(terminal, y)
    assert.ok(links, 'expected a link for buffer line ' + y)
    assert.equal(links.length, 1)
    assert.equal(links[0].text, url)
    assert.equal(links[0].range.start.y, 1)
    assert.equal(links[0].range.end.y, 2)
    assert.equal(links[0].range.start.x, 12)
    assert.equal(links[0].range.end.x, url.length - 29)
  }
  assert.equal(provide(terminal, 3), undefined)
  assert.equal(provide(terminal, 0), undefined)
})

test('provideLinks ignores lines without http(s) links', () => {
  const terminal = makeTerminal([
    row('  ready in 320 ms'),
    row('  javascript:alert(1) ftp://example.com/file xhttp://localhost:5173/'),
  ])
  assert.equal(provide(terminal, 1), undefined)
  assert.equal(provide(terminal, 2), undefined)
})

test('activate opens http(s) links only for a plain left click without selection', () => {
  const calls = []
  globalThis.window = { open: (...args) => calls.push(args) }
  try {
    const terminal = makeTerminal([row('  http://localhost:5173/')])
    const links = provide(terminal, 1)
    const link = links[0]
    const click = (overrides = {}) => link.activate({
      button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...overrides,
    }, link.text)

    click({ button: 2 })
    click({ altKey: true })
    click({ ctrlKey: true })
    click({ metaKey: true })
    click({ shiftKey: true })
    terminal.selected = true
    click()
    assert.deepEqual(calls, [])

    terminal.selected = false
    click()
    assert.deepEqual(calls, [['http://localhost:5173/', '_blank', 'noopener,noreferrer']])
  } finally {
    delete globalThis.window
  }
})
