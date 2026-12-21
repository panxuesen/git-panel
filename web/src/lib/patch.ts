import type { Hunk } from './syntax'

export function parsePatch(text: string): Hunk[] {
  const hunks: Hunk[] = []
  let cur: Hunk | null = null
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) { cur = null; continue }
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if (m) { cur = { header: line, oldN: +m[1], newN: +m[2], lines: [] }; hunks.push(cur); continue }
    if (!cur) continue
    if (line.startsWith('\\')) continue
    const t = line[0]
    if (t === '+' || t === '-' || t === ' ') cur.lines.push([t, line.slice(1)])
  }
  return hunks
}
