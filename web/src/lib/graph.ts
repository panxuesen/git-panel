/* ---------- commit graph ----------
   Lanes are computed from each commit's parents (input is newest first, topological).
   Every row draws its own small SVG: straight segments for lanes that pass through,
   smooth curves where a branch forks off or merges in, and a dot for the commit.
   Each lane keeps one colour from where it starts to where it ends. */
import type { Commit } from './types'

export const LANE_COLORS = ['#5aa9ff', '#f5b82e', '#e5488b', '#3ccf91', '#b48cff', '#ff8a4c', '#4fd1e0', '#e3e35a']
export const LANE_W = 14, ROW_H = 22, DOT_R = 3.6
export const laneX = (i: number) => i * LANE_W + LANE_W / 2

export interface Lane { hash: string; color: string; branch: string }
export interface GraphRow {
  commit: Commit; col: number; color: string; branch: string
  before: (Lane | null)[]; after: (Lane | null)[]; closed: number[]; outs: number[]
  tip: boolean; merge: boolean; head: boolean; last?: boolean
}

/* Which branch a commit was made on. Git does not record this, so it is inferred from the graph:
   a lane takes its name from the branch label at its tip (local first, else remote without the
   remote prefix) and passes it down the first-parent line; the lane a merge brings in is named
   from the merge message ("Merge branch 'x'", "Merge pull request #1 from user/x", ...). */
// Branch names labelled on a commit: checked-out first, then local, then remote (prefix dropped).
function labelBranches(refs: string, remotes: Set<string>) {
  const head: string[] = [], local: string[] = [], remote: string[] = []
  for (const p of (refs || '').split(', ').map(r => r.trim())) {
    if (!p || p === 'HEAD' || p.endsWith('/HEAD') || p.startsWith('tag: ')) continue
    if (p.startsWith('HEAD -> ')) head.push(p.slice(8))
    else if (remotes.has(p.split('/')[0]) && p.includes('/')) remote.push(p.slice(p.indexOf('/') + 1))
    else local.push(p)
  }
  return [...new Set([...head, ...local, ...remote])]
}

function mergedBranch(title: string, remotes: Set<string>) {
  const strip = (n: string) => (remotes.has(n.split('/')[0]) && n.includes('/') ? n.slice(n.indexOf('/') + 1) : n)
  let m = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(title || '')
  if (m) return strip(m[1])
  m = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(title || '')
  if (m) return m[1]
  m = /^Merge branch (\S+)/.exec(title || '')
  return m ? strip(m[1].replace(/^['"]|['"]$/g, '')) : ''
}

const MAIN_BRANCHES = new Set(['main', 'master', 'develop', 'dev'])

export function layoutGraph(commits: Commit[], remoteList: string[], current: string): GraphRow[] {
  const remotes = new Set(remoteList)
  const lanes: (Lane | null)[] = []
  let nextColor = 0
  const rows: GraphRow[] = []
  for (const c of commits) {
    // Lanes waiting for this commit (it may close several converging lanes).
    const waiting = lanes.map((l, i) => (l && l.hash === c.hash ? i : -1)).filter(i => i >= 0)
    let col = waiting.length ? waiting[0] : lanes.indexOf(null)
    if (col < 0) col = lanes.length
    // A branch tip: no child above it in the list, so its lane starts at this dot.
    const tip = !waiting.length
    if (tip) lanes[col] = { hash: c.hash, color: LANE_COLORS[nextColor++ % LANE_COLORS.length], branch: '' }
    const color = lanes[col]!.color
    // Where lanes meet (a fork point) the commit belongs to the long-lived branch: main/master
    // first, then the checked-out branch, else the name its lane already carries. A lane with
    // no name yet (a tip) takes it from the branch labels on this commit.
    const names = waiting.map(i => lanes[i]!.branch).filter(Boolean)
    const labels = labelBranches(c.refs, remotes)
    const branch = [...names, ...labels].find(n => MAIN_BRANCHES.has(n))
      || names.find(n => n === current) || lanes[col]!.branch || names[0] || labels[0] || ''
    const before = lanes.map(l => l && { ...l })
    const closed = waiting.slice(1)   // other lanes that end at this commit (merge from below converging)
    closed.forEach(i => { lanes[i] = null })
    // First parent continues in this lane; extra parents get (or join) lanes of their own.
    const [first, ...others] = c.parents
    const outs: number[] = []
    if (first) { lanes[col] = { hash: first, color, branch }; outs.push(col) } else lanes[col] = null
    const merged = mergedBranch(c.title, remotes)
    for (const p of others) {
      let at = lanes.findIndex(l => l && l.hash === p)
      if (at < 0) {
        at = lanes.indexOf(null)
        if (at < 0) at = lanes.length
        lanes[at] = { hash: p, color: LANE_COLORS[nextColor++ % LANE_COLORS.length], branch: '' }
      }
      if (!lanes[at]!.branch && merged) lanes[at]!.branch = merged
      outs.push(at)
    }
    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop()
    rows.push({
      commit: c, col, color, branch, before, after: lanes.map(l => l && { ...l }), closed, outs, tip,
      merge: c.parents.length > 1,
      head: /(^|, )HEAD($| -> |,)/.test(c.refs || ''),
    })
  }
  // The oldest row shown: lines stop at it instead of running off the bottom of the list.
  if (rows.length) rows[rows.length - 1].last = true
  return rows
}

// One commit row: lines from the top edge into the dot, from the dot to the bottom edge,
// and straight pass-through lines for every other lane.
export function rowLines(g: GraphRow) {
  const mid = ROW_H / 2
  const out: { d: string; color: string }[] = []
  const line = (d: string, color: string) => out.push({ d, color })
  const curve = (x1: number, y1: number, x2: number, y2: number) =>
    `M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`
  const x = laneX(g.col)
  // Incoming: this commit's own lane, plus lanes that converge into it.
  g.before.forEach((l, i) => {
    if (!l) return
    if (i === g.col) { if (!g.tip) line(`M${x} 0 L${x} ${mid}`, l.color) }
    else if (g.closed.includes(i)) line(curve(laneX(i), 0, x, mid), l.color)
  })
  // Pass-through lanes (neither this commit's lane nor closed here).
  g.before.forEach((l, i) => {
    if (!l || i === g.col || g.closed.includes(i)) return
    const after = g.after[i]
    if (after && after.hash === l.hash) line(`M${laneX(i)} 0 L${laneX(i)} ${g.last ? mid : ROW_H}`, l.color)
  })
  // Outgoing: first parent straight down, extra parents curve out to their lanes.
  // The last row has no rows below it, so nothing goes out of it.
  if (!g.last) g.outs.forEach((i, n) => {
    const color = g.after[i]?.color || g.color
    if (i === g.col) line(`M${x} ${mid} L${x} ${ROW_H}`, color)
    else line(curve(x, mid, laneX(i), ROW_H), n === 0 ? g.color : color)
  })
  return out
}

// The checked-out commit gets a larger hollow ring, merge commits a ring, others a filled dot.
export function rowDot(g: GraphRow) {
  const base = { cx: laneX(g.col), cy: ROW_H / 2 }
  if (g.head) return { ...base, r: DOT_R + 1.2, fill: '#111517', stroke: g.color, 'stroke-width': 2 }
  if (g.merge) return { ...base, r: DOT_R + 0.6, fill: '#111517', stroke: g.color, 'stroke-width': 1.8 }
  return { ...base, r: DOT_R, fill: g.color }
}

/* Branch / tag labels on a commit row.
   One label per branch name: a local branch absorbs remote branches with the same name at
   the same commit (shown as a cloud icon), so "master, origin/master, gitee/master" becomes a
   single "master ☁" label. The checked-out branch is filled with the lane colour. */
export interface RefItem { name: string; remotes: string[]; current?: boolean; tag?: boolean; remoteOnly?: boolean; title: string }

export function refItems(refs: string, remoteList: string[]): RefItem[] {
  if (!refs) return []
  const remotes = new Set(remoteList)
  let head = ''
  const locals: string[] = [], remoteRefs: string[] = [], tags: string[] = []
  for (const p of refs.split(', ').map(r => r.trim()).filter(Boolean)) {
    if (p.startsWith('HEAD -> ')) { head = p.slice(8); locals.push(head) }
    else if (p === 'HEAD' || p.endsWith('/HEAD')) continue
    else if (p.startsWith('tag: ')) tags.push(p.slice(5))
    else if (remotes.has(p.split('/')[0]) && p.includes('/')) remoteRefs.push(p)
    else locals.push(p)
  }
  const items: RefItem[] = locals.map(name => {
    const same = remoteRefs.filter(r => r.slice(r.indexOf('/') + 1) === name)
    same.forEach(r => remoteRefs.splice(remoteRefs.indexOf(r), 1))
    const current = name === head
    return {
      name, remotes: same, current,
      title: (current ? '当前分支 ' : '本地分支 ') + name + (same.length ? '\n远端也在这里：' + same.join('、') : ''),
    }
  })
  remoteRefs.forEach(r => items.push({ name: r, remotes: [r], remoteOnly: true, title: '远端分支 ' + r }))
  tags.forEach(t => items.push({ name: t, remotes: [], tag: true, title: '标签 ' + t }))
  return items
}

export function moreRefsTitle(items: RefItem[]) {
  return items.map(it => (it.tag ? '标签 ' : '') + it.name
    + (it.remotes.length && !it.remoteOnly ? '（含 ' + it.remotes.join('、') + '）' : '')).join('\n')
}
