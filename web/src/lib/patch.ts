import type { Hunk } from './syntax'

export function parsePatch(text: string): Hunk[] {
  const hunks: Hunk[] = []
  let cur: Hunk | null = null
  for (const line of text.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if (m) { cur = { header: line, oldN: +m[1], newN: +m[2], lines: [] }; hunks.push(cur); continue }
    if (!cur) continue
    if (line.startsWith('\\')) continue
    const t = line[0]
    if (t === '+' || t === '-' || t === ' ') cur.lines.push([t, line.slice(1)])
    else if (line === '') cur.lines.push([' ', ''])
  }
  // A trailing empty line from the split is not part of the hunk.
  const lastHunk = hunks.at(-1)
  const last = lastHunk?.lines.at(-1)
  if (last && last[0] === ' ' && last[1] === '') lastHunk!.lines.pop()
  return hunks
}
