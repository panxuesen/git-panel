// Every operation the panels trigger. Panels only render state and call these.
import { app, call, detailCache, notice, repoName, run } from './store'
import { ask } from './ui/ask'
import { closeDropdown, ddIsOpen, setDropdownStatus } from './ui/dropdown'
import { hideTip } from './ui/tip'
import { baseName, hasUnstaged, isConflict, shortDate, trackBadges } from './lib/format'
import { prefs } from './lib/storage'
import type { DdItem } from './ui/dropdown'
import type { CommitDetail, ConflictView, FileContent, Pushed, Repo, Snapshot, TreeEntry } from './lib/types'

/* ---------- selected repository ---------- */
export function render(s: Snapshot) {
  if (app.state && app.state.path !== s.path) { app.openCommits.clear(); clearDiff() }
  app.state = s
  const i = app.repos.findIndex(r => r.path === s.path)
  if (i >= 0) app.repos[i] = s
  // The remote picked in the commit panel stays while it exists; otherwise the branch's own.
  if (!(app.remoteFor === s.path && s.remotes.includes(app.remote))) {
    app.remote = s.upstream && s.remotes.includes(s.remote) ? s.remote : s.remotes[0] || ''
  }
  app.remoteFor = s.path
}

export async function load() {
  if (app.repo) render(await call('status'))
}

// Store a fresh snapshot of any listed repository; the selected one is re-rendered in full.
export function updateRepo(snap: Snapshot) {
  const i = app.repos.findIndex(x => x.path === snap.path)
  if (i >= 0) app.repos[i] = snap
  if (app.repo === snap.path) render(snap)
}

export function selectRepo(path: string) {
  return run(async () => { app.repo = path; app.message = ''; await load() })()
}

const scopeKey = (c: any) => (c.all ? 'all' : (c.source || '') + ':' + (c.project || c.reason))

export async function refreshRepos(result?: any) {
  result ??= await call('repos', { all: app.allRepos })
  const previous = app.scope && scopeKey(app.scope)
  app.scope = result.context
  app.repos = result.repos
  const scopeChanged = previous !== scopeKey(app.scope)
  if (scopeChanged) { app.filter = ''; app.message = '' }
  if (!app.repos.some(r => r.path === app.repo) || scopeChanged) {
    app.repo = app.repos.find(r => r.path === app.scope!.project)?.path || app.repos[0]?.path || ''
  }
  if (!app.repo) { app.state = null; app.openCommits.clear(); clearDiff(); return }
  if (result.snapshot?.path === app.repo) render(result.snapshot)
  else await load()
}

/* ---------- diff panel ---------- */
export function clearDiff() { app.diff = null; app.activeKey = '' }

export async function listRepoDir(repo: string, path: string): Promise<TreeEntry[]> {
  return call('list_dir', { repo, path })
}

export async function openRepoFile(repo: string, path: string) {
  const key = 'file:' + repo + ':' + path
  app.activeKey = key
  const result = await call<FileContent>('read_file', { repo, path })
  if (app.activeKey !== key) return
  app.diff = {
    title: path, sub: baseName(repo) + ' · 文件内容', fileView: true,
    content: result.content, binary: result.binary, tooLarge: result.tooLarge, size: result.size,
  }
}

export function setDiffMode(mode: 'unified' | 'split') {
  app.diffMode = mode
  prefs.setItem('gp-diff-view', mode)
}

export async function detail(hash: string): Promise<CommitDetail> {
  const key = app.repo + '|' + hash
  if (!detailCache.has(key)) detailCache.set(key, await call('commit_detail', { commit: hash }))
  return detailCache.get(key)!
}

export const openWorkingFile = (path: string, kind: 'staged' | 'unstaged', code: string) => run(async () => {
  const result = await call('diff', { path, staged: kind === 'staged' })
  app.activeKey = kind + ':' + path
  app.diff = {
    title: path, sub: kind === 'staged' ? '已暂存的更改' : code === '??' ? '新文件（未跟踪）' : '工作区更改', ...result,
    blame: { source: kind === 'staged' ? 'staged' : code === '??' ? 'untracked' : 'worktree', path, repo: app.state!.path },
  }
})()

export const openCommitFile = (info: CommitDetail, path: string) => run(async () => {
  const result = await call('commit_diff', { commit: info.hash, path })
  app.activeKey = 'commit:' + info.hash + ':' + path
  app.diff = {
    title: path, sub: info.hash.slice(0, 7) + ' · ' + info.message.split('\n')[0], ...result,
    blame: { source: 'commit', commit: info.hash, path, repo: app.state!.path },
  }
})()

export const toggleCommit = (hash: string) => run(async () => {
  if (app.openCommits.has(hash)) app.openCommits.delete(hash)
  else app.openCommits.set(hash, await detail(hash))
  hideTip()
})()

/* ---------- working tree ---------- */
export const mutate = (op: 'stage' | 'unstage', paths: string[]) => run(async () => { render(await call(op, { paths })) })()

export const discard = (paths: string[], untracked: number) => run(async () => {
  if (paths.some(p => app.activeKey === 'unstaged:' + p)) clearDiff()
  render(await call('discard', { paths }))
  notice(`已放弃 ${paths.length} 个文件的更改` + (untracked ? `，其中 ${untracked} 个未跟踪文件已移到废纸篓` : ''), true)
})()

export const generateMessage = run(async () => {
  if (!app.state?.staged) throw new Error('暂存区为空，无法生成提交信息')
  app.generatingMessage = true
  try {
    const draft = await call('draft')
    if (draft.tree !== app.state.tree) { await load(); throw new Error('暂存区已变，请重新生成') }
    app.message = draft.message
  } finally {
    app.generatingMessage = false
  }
})

export const commit = run(async () => {
  const s = app.state
  if (!s) throw new Error('请先选择仓库')
  if (!s.staged) throw new Error('暂存区为空，无法提交')
  if (!app.message.trim()) throw new Error('请输入提交信息或先生成')
  if (!await ask('提交当前暂存区到 ' + (s.branch || '当前检出位置') + '？')) return
  render(await call('commit', { tree: s.tree, branch: s.branch, message: app.message }))
  app.message = ''
  notice('提交成功', true)
})

export const stash = run(async () => {
  if (!app.state?.files.length) throw new Error('工作区没有改动，无需储藏')
  const result = await call('stash')
  clearDiff(); render(result)
  notice('已储藏全部改动，工作区已恢复干净（共 ' + result.stashCount + ' 条储藏）', true)
})

export const stashPop = run(async () => {
  const result = await call('stash_pop')
  clearDiff(); render(result)
  if (result.popConflict) notice('弹出时有冲突：冲突文件已标在「合并冲突」里，点开文件逐处选择保留哪边，再点 ✓ 标记已解决。这条储藏没有删除，解决后可以手动删掉')
  else notice('已弹出最近一次储藏' + (result.stashCount ? '，还剩 ' + result.stashCount + ' 条' : ''), true)
})

/* ---------- branches ---------- */
// Branches to switch to: local names as-is, remote ones as 'remote:<name>' (checked out as a tracking branch).
export function branchItems(s: Snapshot): DdItem[] {
  const items: DdItem[] = []
  if (!s.branch) items.push({ value: '', label: '（分离的 HEAD）', group: '本地分支', disabled: true })
  for (const b of s.branches) {
    const badges = trackBadges(b.track)
    if (b.elsewhere) badges.push({ text: '其他工作树' })
    items.push({
      value: b.name, label: b.name, group: '本地分支', search: b.name + ' ' + b.upstream,
      sub: [b.upstream ? '→ ' + b.upstream : '未跟踪远端', shortDate(b.date)].filter(Boolean).join(' · '),
      badges, disabled: !!b.elsewhere, title: b.elsewhere ? '已在另一个工作树中检出：' + b.elsewhere : '',
    })
  }
  const localNames = new Set(s.branches.map(b => b.name))
  for (const r of s.remoteBranches) {
    const local = r.name.split('/').slice(1).join('/')
    if (localNames.has(local)) continue
    items.push({ value: 'remote:' + r.name, label: r.name, group: '远端分支（选中后检出为本地跟踪分支）',
      sub: [r.author, shortDate(r.date)].filter(Boolean).join(' · ') })
  }
  return items
}

// 拉取自 merges a *different* branch (local or remote) into the current branch. The current
// branch and its own copies on any remote are left out: bringing those in is what 拉取 does.
export function mergeItems(s: Snapshot): DdItem[] {
  const items: DdItem[] = []
  if (!s.branch) return items
  const sameBranch = (name: string) => name === s.upstream || name.split('/').slice(1).join('/') === s.branch
  for (const b of s.branches) {
    if (b.current) continue
    items.push({ value: 'local:' + b.name, label: b.name, group: '本地分支', search: b.name,
      sub: [b.upstream ? '→ ' + b.upstream : '', shortDate(b.date)].filter(Boolean).join(' · ') })
  }
  for (const r of s.remoteBranches) {
    if (sameBranch(r.name)) continue
    items.push({ value: 'remote:' + r.name, label: r.name, group: '远端分支',
      sub: [r.author, shortDate(r.date)].filter(Boolean).join(' · ') })
  }
  return items
}

const DIRTY = '\n\n工作区有未提交的改动。Git 会尽量带过去；如果会被覆盖，切换会失败，不会丢失改动。'

export const switchBranch = (value: string) => run(async () => {
  const s = app.state
  if (!s || !value || value === s.branch) return
  const dirty = s.files.length ? DIRTY : ''
  if (value.startsWith('remote:')) {
    const ref = value.slice(7)
    if (!await ask('从 ' + ref + ' 创建本地跟踪分支并切换过去？' + dirty)) return
    render(await call('checkout_remote', { ref }))
  } else {
    const target = s.branches.find(b => b.name === value)
    if (target?.elsewhere) throw new Error('该分支已在另一个工作树中检出：' + target.elsewhere)
    if (!await ask('切换到分支 ' + value + '？' + dirty)) return
    render(await call('checkout', { branch: value }))
  }
  clearDiff()
  notice('已切换到 ' + app.state!.branch, true)
})()

// Refresh every remote's branch list; the open dropdown's status line shows progress.
export async function fetchAllRemotes(owner: string) {
  if (app.fetchingAll || app.busy || !app.state?.remotes.length) return
  app.fetchingAll = true
  setDropdownStatus('正在从全部远端拉取分支列表…')
  const repo = app.repo
  try {
    const result = await call('fetch_all')
    if (app.repo !== repo) return
    render(result)
    if (ddIsOpen(owner)) setDropdownStatus('已拉取全部远端分支（' + result.remoteBranches.length + ' 个）')
  } catch (e) {
    if (ddIsOpen(owner)) setDropdownStatus('拉取失败：' + (e as Error).message, true)
  } finally {
    app.fetchingAll = false
  }
}

/* ---------- commits ---------- */
export const isHeadCommit = (c: { hash: string; refs: string }) =>
  app.state?.head ? c.hash === app.state.head : /(^|, )HEAD( ->|,|$)/.test(c.refs || '')

// 切到此版本: check out the commit itself (detached HEAD) to look at the old code.
export const viewCommit = (c: { hash: string; short: string; title: string }) => run(async () => {
  if (app.state?.files.length) throw new Error('工作区有未提交的改动，请先提交或储藏，再切换版本')
  const back = app.state?.branch || app.state?.detachedFrom?.name || ''
  if (!await ask('切到 ' + c.short + '「' + c.title + '」查看？\n'
    + '本地代码会变成这个提交时的版本，不会产生更改，也不会改动任何分支。这时不在分支上，看完请点分支栏的「回到 '
    + (back || '分支') + '」。', '切换')) return
  const result = await call('checkout_commit', { commit: c.hash })
  clearDiff(); render(result)
  notice('正在查看 ' + c.short + ' 的代码' + (back ? '，看完点「回到 ' + back + '」' : ''), true)
})()

// 回滚: the work tree takes the files of this commit; HEAD stays, so the difference shows
// up as changes and committing it adds a new commit on top.
export const rollback = (c: { hash: string; short: string; title: string }) => run(async () => {
  if (app.state?.files.length) throw new Error('工作区有未提交的改动，请先提交或储藏，再回滚')
  if (!await ask('把工作区回滚到 ' + c.short + '「' + c.title + '」？\n'
    + '本地文件会变成这个提交时的内容，分支和提交历史不变。和当前提交的差异会显示为未暂存的更改，提交后会在 '
    + (app.state?.branch || '当前位置') + ' 上新增一次提交。', '回滚')) return
  const result = await call('rollback', { commit: c.hash })
  clearDiff(); render(result)
  const done = result.rolledBack
  notice(done.files ? '已回滚到 ' + done.commit + '，产生 ' + done.files + ' 个文件的更改，确认后提交即可'
    : done.commit + ' 的代码和当前提交一致，没有产生更改', true)
})()

/* ---------- merges and conflicts ---------- */
export function mergeMessage(m: any) {
  if (m.mode === 'conflict') return `正在把 ${m.source} 合并到 ${m.into}：${m.conflicts} 个文件有冲突。在「更改」里点开冲突文件，逐处选择保留哪边，全部解决后点「完成合并」`
  return !m.count ? `${m.into} 已包含 ${m.source} 的全部提交，无需合并`
    : m.mode === 'fast-forward' ? `已把 ${m.source} 合并到 ${m.into}（快进 ${m.count} 个提交）`
    : `已把 ${m.source} 合并到 ${m.into}（${m.count} 个提交，生成了合并提交）`
}

export function askConflictMerge(name: string, w: { source: string; into: string; files: string[] }) {
  const listed = w.files.slice(0, 8).join('、') + (w.files.length > 8 ? ` 等 ${w.files.length} 个文件` : '')
  return ask(`${name}：把 ${w.source} 合并到 ${w.into} 会产生冲突\n冲突文件：${listed}\n\n继续合并后，冲突文件会列在「更改」里，可以逐处选择保留当前（${w.into}）还是传入（${w.source}）的内容，全部解决后点「完成合并」。也可以随时「放弃合并」，回到合并前的状态。`, '仍要合并')
}

// 拉取 when the branch and its upstream have diverged: merge the upstream into it instead.
async function mergeUpstream(result: any) {
  const d = result.diverged, name = baseName(result.path)
  const go = await ask(`${d.branch} 和 ${d.upstream} 已分叉\n本地领先 ${d.ahead} 个提交、落后 ${d.behind} 个提交，无法快进。\n\n要把 ${d.upstream} 合并到 ${d.branch} 吗？会生成一个合并提交；有冲突时会先告诉你。`, '合并')
  if (!go) return { result, message: `已取消：${d.branch} 和 ${d.upstream} 已分叉，没有改动`, warn: true }
  const args = { kind: 'remote', source: d.upstream, branch: d.branch, repo: result.path }
  let merged = await call('sync_branch', args)
  if (merged.wouldConflict) {
    render(merged)
    if (!await askConflictMerge(name, merged.wouldConflict)) return { result: merged, message: '已取消合并，工作区没有改动', warn: true }
    merged = await call('sync_branch', { ...args, allowConflicts: true })
  }
  return { result: merged, message: mergeMessage(merged.merged), warn: merged.merged.mode === 'conflict' }
}

export const mergeCommit = run(async () => { render(await call('merge_commit')); clearDiff(); notice('合并完成，已生成合并提交', true) })
export const mergeAbort = run(async () => { render(await call('merge_abort')); clearDiff(); notice('已放弃合并，回到合并前的状态', true) })

export function showConflict(v: ConflictView) { app.diff = { conflict: v, title: v.path } }

export async function loadConflict(path: string) {
  const view = await call('conflict_view', { path })
  app.activeKey = 'conflict:' + path
  showConflict(view)
}
export const openConflict = (path: string) => run(() => loadConflict(path))()

export const markResolved = (path: string) => run(async () => {
  const r = await call('conflict_mark', { path })
  if (app.activeKey === 'conflict:' + path) clearDiff()
  render(r.snapshot)
})()

export function conflictCall(op: string, args: Record<string, unknown>) {
  const v = app.diff?.conflict
  if (!v) return
  run(async () => {
    try {
      const r = await call(op, { path: v.path, ...args })
      render(r.snapshot)
      if (r.view) showConflict(r.view)
      else { clearDiff(); notice(v.path + ' 已解决', true) }
    } catch (e) {
      // The file changed elsewhere (or the block list did): show the fresh version.
      try { showConflict(await call('conflict_view', { path: v.path })) } catch (_) { clearDiff() }
      throw e
    }
  })()
}

/* ---------- background remote tasks ----------
   Fetch / pull / push run in the background. Only the clicked button shows a spinner;
   every other control stays usable while it runs. */
type TaskResult = { result?: Snapshot; message?: string; warn?: boolean }
export function background(id: string, fn: () => Promise<TaskResult>) {
  return async () => {
    if (app.tasks.has(id) || !app.state) return
    const repo = app.repo, name = baseName(app.state.path)
    app.tasks.set(id, repo)
    const prefix = () => (app.repo === repo ? '' : name + '：')
    try {
      const { result, message, warn } = await fn()
      if (result && app.repo === repo) render(result)
      if (message) notice(prefix() + message, !warn)
    } catch (e) {
      notice(prefix() + (e as Error).message)
    } finally {
      app.tasks.delete(id)
    }
  }
}

export function pushMessage(pushed: Pushed[]) {
  const ok = pushed.filter(p => p.ok).map(p => p.remote)
  const failed = pushed.filter(p => !p.ok)
  const lines: string[] = []
  if (ok.length) lines.push('已推送到 ' + ok.join('、'))
  for (const f of failed) lines.push(f.remote + ' 推送失败：' + f.message)
  return { message: lines.join('\n'), warn: failed.length > 0 }
}

export const fetchRemote = background('fetch', async () => {
  const remote = app.remote
  return { result: await call('fetch', { remote }), message: '已从 ' + remote + ' 检查更新完成' }
})

export const pull = background('pull', async () => {
  if (!app.state?.upstream) throw new Error('当前分支没有跟踪远端分支')
  const result = await call('pull', { remote: app.remote, branch: app.state.branch })
  const s = result.synced
  if (!s && result.diverged) return mergeUpstream(result)
  return { result, message: s.behind ? `拉取完成，${s.branch} 已快进 ${s.behind} 个提交` : `${s.branch} 已是最新` }
})

// Push icon in the message box: only pushes the current branch to the selected remote.
export const pushOne = background('push-one', async () => {
  if (!app.state?.branch) throw new Error('请先检出一个分支')
  const result = await call('push', { remote: app.remote, branch: app.state.branch })
  return { result, ...pushMessage(result.pushed) }
})

// 全自动推送: stage everything, commit with the typed message or an AI draft, then push the
// current branch to every remote.
export const autoPush = background('push', async () => {
  const state = app.state!
  if (!state.branch) throw new Error('请先检出一个分支')
  if (state.files.some(isConflict)) throw new Error('有未解决的冲突，请先处理再推送')
  if (state.truncated) throw new Error('改动文件超过 3000 个，请用仓库列表里的「全自动推送」')
  const repo = app.repo, branch = state.branch
  const unstaged = state.files.filter(hasUnstaged).map(f => f.path)
  let snap: Snapshot = unstaged.length ? await call('stage', { paths: unstaged, repo }) : state
  if (app.repo === repo) render(snap)
  let committed = ''
  if (snap.staged && snap.tree) {
    const tree = snap.tree
    let message = app.repo === repo ? app.message.trim() : ''
    if (!message) {
      try {
        const draft = await call('draft', { repo })
        if (draft.tree !== tree) throw new Error('生成期间暂存区发生了变化，已停止，请重新操作')
        message = draft.message
      } catch (e) { throw new Error('改动已暂存，但生成提交信息失败：' + (e as Error).message) }
    }
    snap = await call('commit', { tree, branch, message, repo })
    if (app.repo === repo) { render(snap); app.message = '' }
    committed = '已提交「' + message.split('\n')[0] + '」\n'
  }
  const result = await call('push_all', { branch, repo })
  const pushed = pushMessage(result.pushed)
  return { result, message: committed + pushed.message, warn: pushed.warn }
})

// Per-remote push inside the remote dropdown.
export async function pushToRemote(remote: string) {
  const repo = app.repo, name = repoName()
  const id = 'remote:' + remote
  if (app.tasks.has(id) || !app.state?.branch) return
  app.tasks.set(id, repo)
  try {
    const result = await call('push', { remote, branch: app.state.branch })
    if (app.repo === repo) render(result)
    const { message, warn } = pushMessage(result.pushed)
    notice((app.repo === repo ? '' : name + '：') + message, !warn)
  } catch (err) {
    notice((app.repo === repo ? '' : name + '：') + (err as Error).message)
  } finally {
    app.tasks.delete(id)
  }
}

/* ---------- per-repository quick actions ----------
   Each row in the repository list has 检查更新 / 拉取 / 推送 / 升级版本号. They run in the
   background for that repository only (one at a time per repository). The header's 全部…
   buttons run the same actions on every listed repository. */
export interface RepoAction { key: string; label: string; op: string; title: string; batch?: boolean; confirm?: boolean; batchLabel?: string }
export const REPO_ACTIONS: RepoAction[] = [
  { key: 'fetch', label: '检查更新', op: 'repo_fetch', batch: true,
    title: '检查更新（git fetch）：从所有远端下载最新的提交和分支信息，只更新远端分支记录，不改本地分支和工作区' },
  { key: 'sync', label: '拉取', op: 'repo_sync', batch: true,
    title: '拉取：检查当前分支跟踪的远端有没有更新，并把当前分支快进到远端（只快进，分叉或会覆盖未提交改动时拒绝）' },
  { key: 'push', label: '全自动推送', batchLabel: '全部推送', op: 'repo_push', confirm: true, batch: true,
    title: '全自动推送：暂存全部改动，用 AI 生成提交信息并提交，再推送当前分支到它跟踪的远端（没有就推到 origin）。AI 生成会通过已配置的 AI API 发送暂存区差异' },
  { key: 'bump', label: '升级版本号', op: 'bump_version', confirm: true,
    title: '升级版本号：检查远端更新后，读取最近更新的 10 个分支里 package.json 的 version，取最大的版本把最后一位加 1，写入工作区的 package.json（不提交）' },
]

function repoActionMessage(key: string, r: any): { message: string; warn?: boolean } {
  const name = baseName(r.path)
  if (key === 'fetch') return { message: r.upstream ? `${name}：已检查更新，${r.branch} 落后 ${r.behind}、领先 ${r.ahead}` : `${name}：已检查更新` }
  if (key === 'sync') {
    const s = r.synced
    return { message: s.behind ? `${name}：拉取完成，${s.branch} 已快进 ${s.behind} 个提交` : `${name}：${s.branch} 已是最新` }
  }
  if (key === 'push') {
    const p = r.pushed[0]
    const head = r.committed ? `${name}：已提交「${r.committed.message}」（${r.committed.files} 个文件）` : `${name}：没有新改动`
    if (!p) return { message: head + '，也没有要推送的提交' }
    return p.ok ? { message: head + `，已推送到 ${p.remote}` } : { message: head + `，推送到 ${p.remote} 失败：${p.message}`, warn: true }
  }
  const b = r.bumped
  const list = b.checked.map((c: any) => c.branch + ' ' + c.version).join('、')
  return { message: `${name}：版本号 ${b.from || '（无）'} → ${b.to}（最新是 ${b.source} 的 ${b.latest}，未提交）\n读取的分支：${list || '无'}` }
}

// Run one action on one repository. Resolves to {message, warn} and never throws.
export async function execRepoAction(r: Repo, action: RepoAction) {
  app.repoTasks.set(r.path, action.key)
  try {
    const result = await call(action.op, { repo: r.path })
    const out = repoActionMessage(action.key, result)
    updateRepo(result)
    return { message: out.message, warn: !!out.warn }
  } catch (e) {
    return { message: baseName(r.path) + '：' + (e as Error).message, warn: true }
  } finally {
    app.repoTasks.delete(r.path)
  }
}

export function runRepoAction(r: Repo, action: RepoAction) {
  if (app.repoTasks.has(r.path)) return
  execRepoAction(r, action).then(({ message, warn }) => notice(message, !warn))
}

// 全部…: the row action on each listed repository, up to 3 at a time, one result line each.
export async function runBatch(action: RepoAction) {
  const list = app.repos.slice()
  if (!list.length) { notice('没有可操作的仓库'); return }
  app.batch = { key: action.key, done: 0, total: list.length }
  const lines: { message: string; warn: boolean }[] = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      const r = list[i]
      // A repository already busy with its own row action is skipped, not queued.
      lines[i] = app.repoTasks.has(r.path)
        ? { message: baseName(r.path) + '：正在执行其他操作，已跳过', warn: true }
        : await execRepoAction(r, action)
      app.batch.done++
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, list.length) }, worker))
  const failed = lines.filter(l => l.warn).length
  notice(`${action.batchLabel || '全部' + action.label}完成：${list.length - failed} 个成功` + (failed ? `，${failed} 个失败或跳过` : '')
    + '\n' + lines.map(l => l.message).join('\n'), !failed)
  app.batch = { key: '', done: 0, total: 0 }
}

/* ---------- per-repository branch pickers: 切换分支 / 拉取自 ---------- */
export async function repoPickerAction(snap: Snapshot, mode: 'switch' | 'pull', item: DdItem) {
  const path = snap.path, name = baseName(path)
  if (app.repoTasks.has(path)) { notice(name + '：正在执行其他操作'); return }
  let op: string, args: Record<string, unknown>, prompt: string
  if (mode === 'switch') {
    const dirty = snap.files.length ? DIRTY : ''
    if (item.value.startsWith('remote:')) {
      const ref = item.value.slice(7)
      op = 'checkout_remote'; args = { ref }
      prompt = `${name}：从 ${ref} 创建本地跟踪分支并切换过去？` + dirty
    } else {
      op = 'checkout'; args = { branch: item.value }
      prompt = `${name}：切换到分支 ${item.value}？` + dirty
    }
  } else {
    const at = item.value.indexOf(':')
    const kind = item.value.slice(0, at), source = item.value.slice(at + 1)
    op = 'sync_branch'; args = { kind, source, branch: snap.branch }
    prompt = `${name}：把 ${source} 合并到 ${snap.branch}？\n能快进就快进，否则生成一个合并提交；会产生冲突时会先告诉你，再决定要不要合并。`
  }
  if (!await ask(prompt)) return
  if (app.repoTasks.has(path)) { notice(name + '：正在执行其他操作'); return }
  app.repoTasks.set(path, mode)
  try {
    let result = await call(op, { repo: path, ...args })
    if (result.wouldConflict) {
      updateRepo(result)
      if (!await askConflictMerge(name, result.wouldConflict)) { notice(name + '：已取消合并，工作区没有改动'); return }
      result = await call(op, { repo: path, ...args, allowConflicts: true })
    }
    if (mode === 'switch' && app.repo === path) clearDiff()
    updateRepo(result)
    if (result.merged?.mode === 'conflict') notice(name + '：' + mergeMessage(result.merged))
    else notice(name + '：' + (mode === 'switch' ? '已切换到 ' + result.branch : mergeMessage(result.merged)), true)
  } catch (e) {
    notice(name + '：' + (e as Error).message)
  } finally {
    app.repoTasks.delete(path)
  }
}

/* ---------- repository settings ---------- */
// 初始化 Git 仓库: git init in the followed project, optionally adding remote origin.
export const initRepo = run(async () => {
  const project = app.scope?.project
  if (!project) return
  const values = await ask('在这个文件夹初始化 Git 仓库？\n' + project
    + '\n\n会创建 master 分支；没有 .gitignore 和 README.md 时自动生成。之后暂存、提交、推送即可，第一次推送会自动跟踪远端的 master。'
    + '\n远端地址可以留空，以后在远端下拉框里再设置。',
    '初始化', [{ label: '远端仓库地址（origin，可留空）', placeholder: 'https://github.com/用户名/仓库.git 或 git@github.com:用户名/仓库.git' }])
  if (!values) return
  const done = await call('init_repo', { remoteUrl: values[0] })
  app.repo = done.path
  await refreshRepos()
  notice('已初始化 Git 仓库（分支 ' + done.branch + '）'
    + (done.created.length ? '，已生成 ' + done.created.join('、') : '')
    + (done.remote ? '，远端 origin → ' + done.remote : ''), true)
})

// 提交人: the repository's own user.name / user.email (git config --local).
export const editIdentity = run(async () => {
  const id = app.state?.identity
  if (!id) return
  const local = (f: 'name' | 'email') => (id[(f + 'Scope') as 'nameScope'] === 'local' ? id[f] : '')
  const fallback = [id.nameDefault, id.emailDefault].every(Boolean)
    ? '留空则使用全局设置：' + id.nameDefault + ' <' + id.emailDefault + '>' : '留空则删除这个仓库的设置'
  const values = await ask('修改 ' + repoName() + ' 的提交人\n只对这个仓库生效（写入 .git/config），之后的提交都用它。已有提交不会改变。\n' + fallback,
    '保存', [{ label: '提交人名（user.name）', value: local('name'), placeholder: id.nameDefault || '例如 张三' },
           { label: '提交邮箱（user.email）', value: local('email'), placeholder: id.emailDefault || 'name@example.com' }])
  if (!values) return
  const result = await call('set_identity', { name: values[0], email: values[1] })
  render(result)
  const now = result.identity
  notice(now.name && now.email ? '提交人已设为 ' + now.name + ' <' + now.email + '>' : '已清除这个仓库的提交人设置，目前没有可用的提交人', !!(now.name && now.email))
})

// 设置远端地址: add a remote, or change the URL of `name`.
export const editRemote = (name?: string) => run(async () => {
  const s = app.state
  if (!s) return
  closeDropdown()
  const fields = [{ label: '远端仓库地址', value: name ? s.remoteUrls[name] || '' : '',
    placeholder: 'https://github.com/用户名/仓库.git 或 git@github.com:用户名/仓库.git' }]
  if (!name) fields.unshift({ label: '远端名称', value: s.remotes.includes('origin') ? '' : 'origin', placeholder: 'origin' })
  const values = await ask(name ? '修改远端 ' + name + ' 的地址' : '添加远端仓库', '保存', fields)
  if (!values) return
  const [remote, url] = name ? [name, values[0]] : values
  const result = await call('set_remote', { name: remote, url })
  render(result)
  app.remote = result.remoteSet.name
  notice((result.remoteSet.mode === 'added' ? '已添加远端 ' : '已更新远端 ') + result.remoteSet.name + ' → ' + result.remoteSet.url, true)
})()
