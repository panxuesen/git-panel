import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { findLinks, openHttpUrl } from './links'

type CellPosition = { x: number; y: number }

function readRow(line: IBufferLine, row: number, chars: string[], cells: CellPosition[]) {
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x)
    if (!cell) continue
    if (cell.getWidth() === 0) continue
    const text = cell.getChars() || ' '
    for (let index = 0; index < text.length; index++) {
      chars.push(text[index])
      cells.push({ x, y: row })
    }
  }
}

function readLogicalLine(terminal: Terminal, bufferLineNumber: number): { text: string; cells: CellPosition[] } | null {
  const buffer = terminal.buffer.active
  if (bufferLineNumber < 0 || bufferLineNumber >= buffer.length) return null
  let startRow = bufferLineNumber
  while (startRow > 0 && buffer.getLine(startRow - 1)?.isWrapped) startRow--
  const chars: string[] = []
  const cells: CellPosition[] = []
  for (let row = startRow; row < buffer.length; row++) {
    const line = buffer.getLine(row)
    if (!line) break
    if (row > startRow && !line.isWrapped) break
    readRow(line, row, chars, cells)
  }
  return { text: chars.join(''), cells }
}

export class TerminalLinkProvider implements ILinkProvider {
  constructor(private readonly terminal: Terminal) {}

  provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void): void {
    const logical = readLogicalLine(this.terminal, bufferLineNumber)
    if (!logical) {
      callback(undefined)
      return
    }
    const links: ILink[] = []
    for (const match of findLinks(logical.text)) {
      const start = logical.cells[match.index]
      const end = logical.cells[match.index + match.text.length - 1]
      if (!start || !end) continue
      links.push({
        range: { start: { x: start.x + 1, y: start.y + 1 }, end: { x: end.x + 1, y: end.y + 1 } },
        text: match.text,
        decorations: { underline: true, pointerCursor: true },
        activate: (event: MouseEvent, text: string) => this.activate(event, text),
      })
    }
    callback(links.length ? links : undefined)
  }

  private activate(event: MouseEvent, text: string): void {
    if (event.button !== 0) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (this.terminal.hasSelection()) return
    openHttpUrl(text)
  }
}
