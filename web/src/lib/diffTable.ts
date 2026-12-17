/* The diff as HTML table rows. Built as one string (not one Vue node per line) because a diff
   can have tens of thousands of lines; the 差异 panel inserts it with v-html. Every value that
   comes from the patch goes through escHtml or the highlighter, which escapes too. */
import { escHtml, sideStates, type Hunk, type Painter } from './syntax'

const td = (cls: string, text: string | number) => `<td class="${cls}">${escHtml(String(text))}</td>`
const code = (cls: string, html: string) => `<td class="${cls}">${html}</td>`
const tr = (cells: string, old?: number, neu?: number, cls = '') =>
  `<tr${cls ? ` class="${cls}"` : ''}${old !== undefined ? ` data-old="${old}"` : ''}${neu !== undefined ? ` data-new="${neu}"` : ''}>${cells}</tr>`
// table-layout:fixed sizes columns from the first row, which is a full-width hunk header,
// so the widths must come from a colgroup.
const cols = (spec: string[]) => '<colgroup>' + spec.map(w => (w ? `<col style="width:${w}">` : '<col>')).join('') + '</colgroup>'

export function splitTable(hunks: Hunk[], P: Painter) {
  const out = [cols(['46px', '', '46px', ''])]
  for (const h of hunks) {
    out.push(`<tr class="hunk"><td colspan="4">${escHtml(h.header)}</td></tr>`)
    let o = h.oldN, n = h.newN, i = 0
    const [so, sn] = sideStates(h, P)
    while (i < h.lines.length) {
      if (h.lines[i][0] === ' ') {
        const t = h.lines[i][1]
        out.push(tr(td('n', o) + code('code l', P.line(t, so)) + td('n', n) + code('code', P.line(t, sn)), o, n))
        o++; n++; i++
        continue
      }
      const dels: string[] = [], adds: string[] = []
      while (i < h.lines.length && h.lines[i][0] === '-') dels.push(h.lines[i++][1])
      while (i < h.lines.length && h.lines[i][0] === '+') adds.push(h.lines[i++][1])
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
        const oldN = k < dels.length ? o : undefined, newN = k < adds.length ? n : undefined
        const left = k < dels.length ? td('n del', o++) + code('code l del', P.line(dels[k], so)) : td('n blank', '') + td('code l blank', '')
        const right = k < adds.length ? td('n add', n++) + code('code add', P.line(adds[k], sn)) : td('n blank', '') + td('code blank', '')
        out.push(tr(left + right, oldN, newN))
      }
    }
  }
  return out.join('')
}

export function unifiedTable(hunks: Hunk[], P: Painter) {
  const out = [cols(['46px', '46px', ''])]
  for (const h of hunks) {
    out.push(`<tr class="hunk"><td colspan="3">${escHtml(h.header)}</td></tr>`)
    let o = h.oldN, n = h.newN
    const [so, sn] = sideStates(h, P)
    for (const [t, text] of h.lines) {
      // Context lines advance both sides' state; the right (new) side is the one shown.
      if (t === ' ') { P.line(text, so); out.push(tr(td('n', o) + td('n', n) + code('code', ' ' + P.line(text, sn)), o, n)); o++; n++ }
      else if (t === '-') { out.push(tr(td('n del', o) + td('n del', '') + code('code del', '-' + P.line(text, so)), o)); o++ }
      else { out.push(tr(td('n add', '') + td('n add', n) + code('code add', '+' + P.line(text, sn)), undefined, n)); n++ }
    }
  }
  return out.join('')
}
