// Every operation the panels trigger. Panels only render state and call these.
import { app, call, detailCache, notice, repoName, run } from './store'
import { ask } from './ui/ask'
import { closeDropdown, ddIsOpen, setDropdownStatus } from './ui/dropdown'
import { hideTip } from './ui/tip'
import { baseName, hasUnstaged, isConflict, shortDate, trackBadges } from './lib/format'
import { prefs, sessionPrefs } from './lib/storage'
import type { DdButton, DdItem } from './ui/dropdown'
import type { CommitDetail, ConflictView, FileContent, PlanRepo, ProjectPlan, Pushed, RecentProject, RemoteBranch, Repo, SavedPlan, Snapshot, TreeEntry } from './lib/types'

/* ---------- selected repository ---------- */
export function render(s: Snapshot) {
  if (app.repo !== s.path) return
  const generated = app.generatedMessage
  if (generated && (generated.repo !== s.path || generated.tree !== s.tree
      || generated.head !== s.head || generated.branch !== s.branch)) {
    if (app.message === generated.message) app.message = ''
    app.generatedMessage = null
  }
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
  const repo = app.repo
  if (!repo) return
  if (app.state?.path !== repo) {
    app.state = null
    app.openCommits.clear()
    clearDiff()
  }
  const snapshot = await call<Snapshot>('status', { repo })
  if (app.repo === repo) render(snapshot)
}

// Store a fresh snapshot of any listed repository; the selected one is re-rendered in full.
export function updateRepo(snap: Snapshot) {
  const i = app.repos.findIndex(x => x.path === snap.path)
  if (i >= 0) app.repos[i] = snap
  if (app.repo === snap.path) render(snap)
}

export function selectRepo(path: string) {
  return run(async () => { app.repo = path; app.message = ''; app.generatedMessage = null; await load() })()
}

const scopeKey = (c: any) => (c.plan ? 'plan' : c.all ? 'all' : (c.source || '') + ':' + (c.project || c.reason))

/* ---------- 最近打开: projects seen while following the agent ---------- */
export function rememberRecentProject(project: { project?: string | null; name?: string; source?: string }) {
  const path = project.project
  if (!path) return
  const existing = app.recentProjects.find(p => p.path === path)
  const name = project.name || existing?.name || baseName(path)
  const source = project.source ?? existing?.source ?? ''
  const first = app.recentProjects[0]
  if (first && first.path === path && first.name === name && first.source === source) return
  const entry: RecentProject = { path, name, source, at: Date.now() }
  app.recentProjects = [entry, ...app.recentProjects.filter(p => p.path !== path)]
  prefs.setItem('gp-recent-projects', JSON.stringify(app.recentProjects))
}

// 最近打开: show a project recorded while following the agent, without changing the agent's project.
export const openRecentProject = run(async (path: string) => {
  const previousMode = app.scopeMode
  const previousProject = app.recentProject
  app.scopeMode = 'recent'
  app.recentProject = path
  app.scopeLoading = true
  try {
    await refreshRepos()
    sessionPrefs.setItem('git-panel-recent-project', path)
    rememberRecentProject({ project: path })
  } catch (e) {
    app.scopeMode = previousMode
    app.recentProject = previousProject
    throw e
  } finally { app.scopeLoading = false }
})

// 最近打开: forget a project; if it is the one on screen, go back to following the agent.
export const removeRecentProject = run(async (path: string) => {
  app.recentProjects = app.recentProjects.filter(p => p.path !== path)
  prefs.setItem('gp-recent-projects', JSON.stringify(app.recentProjects))
  if (app.scopeMode === 'recent' && app.recentProject === path) {
    app.scopeMode = 'follow'
    app.recentProject = ''
    sessionPrefs.removeItem('git-panel-recent-project')
    await refreshRepos()
  }
})

export async function refreshRepos(result?: any, refreshScan = false) {
  if (app.scopeMode === 'recent' && !app.recentProject) app.scopeMode = 'follow'
  // Let the first response carry the selected snapshot: otherwise a scope switch needs
  // a second (snapshot) round trip before the page can show the new project.
  result ??= await call('repos', { all: app.scopeMode !== 'follow' && app.scopeMode !== 'recent', refreshScan, withSnapshot: true,
    scanRoots: app.scanRoots ?? undefined, plan: app.scopeMode === 'project' ? app.plan : undefined,
    recentProject: app.scopeMode === 'recent' ? app.recentProject : undefined })
  const previous = app.scope && scopeKey(app.scope)
  app.scope = result.context
  app.repos = result.repos
  if (app.scopeMode === 'follow' && app.scope?.project && app.scope.source !== '本机') rememberRecentProject(app.scope)
  const scopeChanged = previous !== scopeKey(app.scope)
  if (scopeChanged) { app.filter = ''; app.message = ''; app.generatedMessage = null }
  if (!app.repos.some(r => r.path === app.repo) || (scopeChanged && !app.scope!.all)) {
    app.message = ''
    app.generatedMessage = null
    app.repo = app.repos.find(r => r.path === app.scope!.project)?.path || app.repos[0]?.path || ''
  }
  if (!app.repo) { app.state = null; app.openCommits.clear(); clearDiff(); return }
  if (result.snapshot?.path === app.repo) render(result.snapshot)
  else await load()
}

// 项目: sign in to the wiki of a pasted link; the server verifies the login and keeps the
// session (or the form sign-in cookie) on this machine for later imports. Throws on failure.
export async function authorizeWiki(input: string, login: { username: string; secret: string }) {
  return call<{ title: string; origin: string }>('wiki_auth', { input, login })
}

// 项目: 网页授权 — pick up the wiki session a local browser is already signed in with (only that
// wiki's cookies are read); `open` opens the wiki login page when no session is found yet.
export async function authorizeWikiViaBrowser(input: string, open: boolean) {
  return call<{ title?: string; origin?: string; waiting?: boolean }>('wiki_auth', { input, browser: true, open })
}

// 项目: read a release plan from text or a wiki link, list its local repositories and switch
// each one to its release branch (dirty ones are stashed first). The plan is kept in the
// 需求列表. Throws, so the dialog can show the error and stay open.
export async function importProject(input: string, kind: ProjectPlan['kind'], login?: { username: string; secret: string }) {
  input = input.trim()
  const parsed = await call<Pick<ProjectPlan, 'title' | 'groups'>>('parse_project', { input, login })
  const plan: ProjectPlan = { ...parsed, kind, input }
  const result = await call('repos', { all: true, plan, switchBranches: true, refreshScan: true, withSnapshot: true,
    scanRoots: app.scanRoots ?? undefined })
  const entry = planEntry(plan, result, Date.now())
  app.plans = [entry, ...app.plans.filter(p => p.input !== input)]
  const { text, ok } = await activatePlan(result, entry)
  notice(text, ok)
}

// 需求列表: switch to another imported requirement and move its repositories to its release branches.
export const switchPlan = run(async (saved: SavedPlan) => {
  const plan: ProjectPlan = { title: saved.title, groups: saved.groups, kind: saved.kind, input: saved.input }
  const result = await call('repos', { all: true, plan, switchBranches: true, refreshScan: false, withSnapshot: true,
    scanRoots: app.scanRoots ?? undefined })
  const entry = planEntry(plan, result, saved.savedAt)
  app.plans = app.plans.map(p => p.input === entry.input ? entry : p)
  const { text, ok } = await activatePlan(result, entry)
  notice(text, ok)
})

// 需求列表: read the requirement again through its link (projects or release branches may have been
// added since the import) and switch every matched repository to the updated release branch.
export const updatePlan = run(async (saved: SavedPlan) => {
  try {
    await applyPlanUpdate(saved, saved.input)
  } catch (e) {
    const message = (e as Error).message
    throw new Error('更新需求失败：' + message
      + (/登录|权限|授权/.test(message) ? '（可在「导入项目」里重新网页授权后再更新）' : ''))
  }
})

// 需求列表: update a requirement from hand-edited text or a changed link. Throws, so the edit
// dialog can show the error and stay open.
export async function updatePlanInput(saved: SavedPlan, input: string) {
  await applyPlanUpdate(saved, input.trim())
}

async function applyPlanUpdate(saved: SavedPlan, input: string) {
  if (!input) throw new Error('请填写 wiki 链接或项目文字')
  const parsed = await call<Pick<ProjectPlan, 'title' | 'groups'>>('parse_project', { input })
  const plan: ProjectPlan = { ...parsed, kind: saved.kind, input }
  const result = await call('repos', { all: true, plan, switchBranches: true, refreshScan: true, withSnapshot: true,
    scanRoots: app.scanRoots ?? undefined })
  const entry = planEntry(plan, result, saved.savedAt)
  if (saved.input === entry.input) app.plans = app.plans.map(p => p.input === entry.input ? entry : p)
  else app.plans = [entry, ...app.plans.filter(p => p.input !== entry.input && p.input !== saved.input)]
  const { text, ok } = await activatePlan(result, entry)
  notice([planChanges(saved, plan), text].filter(Boolean).join('\n'), ok)
}

// 需求列表: forget a requirement (repositories are not touched); its view falls back to the next one.
export const removePlan = run(async (saved: SavedPlan) => {
  const remaining = app.plans.filter(p => p.input !== saved.input)
  app.plans = remaining
  prefs.setItem('gp-project-plans', JSON.stringify(remaining))
  if (app.plan?.input !== saved.input) return
  const next = remaining[0]
  if (next) {
    app.plan = next
    prefs.setItem('gp-project-plan', JSON.stringify(next))
    app.filter = ''
    await refreshRepos()
  } else {
    app.plan = null
    prefs.removeItem('gp-project-plan')
    app.scopeMode = 'follow'
    await refreshRepos()
  }
})

function planEntry(plan: ProjectPlan, result: any, savedAt: number): SavedPlan {
  return { ...plan, savedAt, matched: Object.keys(result.context.plan.repos).length }
}

async function activatePlan(result: any, entry: SavedPlan) {
  app.plan = entry
  app.scopeMode = 'project'
  prefs.setItem('gp-project-plans', JSON.stringify(app.plans))
  prefs.setItem('gp-project-plan', JSON.stringify(entry))
  app.filter = ''
  clearDiff()
  await refreshRepos(result)
  return projectNotice(result)
}

// What an update changed in a requirement: services added or dropped, and new release branches.
function planChanges(before: ProjectPlan, after: ProjectPlan) {
  const branchesOf = (p: ProjectPlan) => {
    const kinds = p.kind === 'all' ? '' : p.kind
    const map = new Map<string, { name: string; branches: string[] }>()
    for (const g of p.groups) {
      for (const s of g.services) {
        if (kinds && s.kind !== kinds) continue
        const key = s.name.toLowerCase()
        const entry = map.get(key) || { name: s.name, branches: [] }
        if (g.branch && !entry.branches.includes(g.branch)) entry.branches.push(g.branch)
        map.set(key, entry)
      }
    }
    return map
  }
  const old = branchesOf(before), now = branchesOf(after)
  const added = [...now.values()].filter(s => !old.has(s.name.toLowerCase())).map(s => s.name)
  const removed = [...old.values()].filter(s => !now.has(s.name.toLowerCase())).map(s => s.name)
  const moved = [...now.entries()].filter(([key, s]) => {
    const was = old.get(key)
    return was && was.branches.join(' / ') !== s.branches.join(' / ')
  }).map(([key, s]) => `${s.name}（${old.get(key)!.branches.join(' / ') || '无'} → ${s.branches.join(' / ') || '无'}）`)
  const lines = [
    added.length ? '新增服务：' + added.join('、') : '',
    removed.length ? '移除服务：' + removed.join('、') : '',
    moved.length ? '分支变更：' + moved.join('；') : '',
  ].filter(Boolean)
  return lines.length ? '需求已更新：\n' + lines.join('\n') : '需求已更新：没有新增服务或分支变更'
}

// Notice after an import or a requirement switch: repositories found, stashed changes, failures, missing.
function projectNotice(result: any) {
  const matched = Object.entries<PlanRepo>(result.context.plan.repos)
  const failed = matched.filter(([, r]) => r.error)
  const stashed = matched.filter(([, r]) => r.stashed)
  const missing: string[] = result.context.plan.missing
  const text = [
    `找到 ${matched.length} 个仓库，${matched.length - failed.length} 个已在目标分支`,
    stashed.length ? `已自动储藏改动：${stashed.map(([path]) => baseName(path)).join('、')}（切换分支前储藏，可在提交面板「弹出」里恢复）` : '',
    ...failed.map(([path, r]) => `${baseName(path)} 未切换：${r.error}`),
    missing.length ? '本地未找到：' + missing.join('、') : '',
  ].filter(Boolean).join('\n')
  return { text, ok: !failed.length && !missing.length }
}

/* ---------- diff panel ---------- */
export function clearDiff() { app.diff = null; app.activeKey = '' }

export async function listRepoDir(repo: string, path: string): Promise<TreeEntry[]> {
  return call('list_dir', { repo, path })
}

// 文件和目录: open a repository file or directory in Finder / Explorer / xdg-open.
export const revealInFolder = run(async (repo: string, path: string, kind: 'dir' | 'file') => {
  await call('open_in_folder', { repo, path, kind })
})

// 文件和目录: create, rename, delete, copy/cut and paste inside the repository tree.
export const createRepoEntry = run(async (repo: string, parent: string, kind: 'file' | 'dir') => {
  const values = await ask((kind === 'dir' ? '新建文件夹' : '新建文件') + '\n在 ' + (parent || '仓库根目录') + ' 中创建',
    '创建', [{ label: kind === 'dir' ? '文件夹名称' : '文件名', placeholder: kind === 'dir' ? '例如 docs' : '例如 README.md' }])
  if (!values) return
  const name = values[0]
  if (!name) { notice('请输入名称'); return }
  const result = await call('create_entry', { repo, path: parent, name, kind })
  if (result.snapshot) updateRepo(result.snapshot)
  notice((kind === 'dir' ? '已新建文件夹：' : '已新建文件：') + result.path, true)
  return result as { path: string; kind: 'file' | 'dir'; name: string }
})

function fileDraftKeys(repo: string, path: string) {
  const key = 'file:' + repo + ':' + path
  return [...app.fileDrafts.keys()].filter(item => item === key || item.startsWith(key + '/'))
}

function validateDraftDestination(sourceRepo: string, source: string, repo: string, target: string) {
  const sourceKeys = new Set(fileDraftKeys(sourceRepo, source))
  if (fileDraftKeys(repo, target).some(key => !sourceKeys.has(key))) {
    throw new Error('目标位置还有编辑中的文件，请先保存或取消编辑')
  }
}

function moveFileDrafts(sourceRepo: string, source: string, repo: string, target: string) {
  const from = 'file:' + sourceRepo + ':' + source
  const to = 'file:' + repo + ':' + target
  for (const key of fileDraftKeys(sourceRepo, source)) {
    const draft = app.fileDrafts.get(key)!
    app.fileDrafts.delete(key)
    app.fileDrafts.set(to + key.slice(from.length), draft)
  }
}

export const renameRepoEntry = run(async (repo: string, path: string, current: string) => {
  const values = await ask('重命名\n' + path, '保存', [{ label: '新名称', value: current }])
  if (!values) return
  const name = values[0]
  if (!name) { notice('请输入名称'); return }
  if (name === current) return
  const target = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) + name : name
  validateDraftDestination(repo, path, repo, target)
  const result = await call('rename_entry', { repo, path, name })
  moveFileDrafts(repo, path, repo, result.path)
  if (result.snapshot) updateRepo(result.snapshot)
  notice('已重命名：' + result.path, true)
  return result as { path: string; oldPath: string }
})

export const deleteRepoEntry = run(async (repo: string, path: string, kind: 'file' | 'dir') => {
  const draftKeys = fileDraftKeys(repo, path)
  const hasUnsaved = draftKeys.some(key => { const draft = app.fileDrafts.get(key)!; return draft.content !== draft.original })
  const ok = await ask('删除' + (kind === 'dir' ? '文件夹' : '文件') + '？\n' + path
    + '\n\n将移到废纸篓，可在废纸篓中恢复。' + (hasUnsaved ? '\n未保存的编辑内容将被丢弃。' : ''), '移到废纸篓')
  if (!ok) return
  const result = await call('delete_entry', { repo, path })
  for (const key of draftKeys) app.fileDrafts.delete(key)
  if (result.snapshot) updateRepo(result.snapshot)
  notice('已移到废纸篓：' + path, true)
  return result as { path: string }
})

export function copyRepoEntry(repo: string, path: string, cut = false) {
  app.fileClipboard = { repo, paths: [path], cut }
  notice((cut ? '已剪切：' : '已复制：') + path, true)
}

export const pasteRepoEntries = run(async (repo: string, target: string) => {
  const clip = app.fileClipboard
  if (!clip || !clip.paths.length) { notice('剪贴板为空'); return }
  if (clip.cut) {
    for (const source of clip.paths) {
      const name = source.split('/').at(-1) || source
      validateDraftDestination(clip.repo, source, repo, target ? target + '/' + name : name)
    }
  }
  const result = await call('paste_entries', { repo, sourceRepo: clip.repo, sources: clip.paths, target, cut: clip.cut })
  if (clip.cut) {
    clip.paths.forEach((source, index) => moveFileDrafts(clip.repo, source, repo, result.paths[index]))
  }
  if (result.snapshot) updateRepo(result.snapshot)
  if (result.sourceSnapshot) updateRepo(result.sourceSnapshot)
  if (clip.cut) app.fileClipboard = null
  notice((clip.cut ? '已移动 ' : '已粘贴 ') + result.paths.length + ' 个项目', true)
  return result as { paths: string[] }
})

export async function openRepoFile(repo: string, path: string) {
  const key = 'file:' + repo + ':' + path
  if (app.activeKey !== key) app.diff = null
  app.activeKey = key
  const result = await call<FileContent>('read_file', { repo, path })
  if (app.activeKey !== key || app.repo !== repo) return
  showRepoFile(repo, path, result)
}

function showRepoFile(repo: string, path: string, result: FileContent) {
  app.diff = {
    title: path, sub: baseName(repo) + ' · 文件内容', fileView: true, ...result,
    blame: { source: 'file', repo, path, revision: result.revision },
  }
}

export function beginRepoFileEdit() {
  const file = app.diff
  if (!file?.fileView || !file.editable || !file.revision) return
  if (app.fileDrafts.has(app.activeKey)) return
  const original = (file.content || '').replace(/\r\n|\r/g, '\n')
  app.fileDrafts.set(app.activeKey, { original, content: original, revision: file.revision })
}

export const editChangedFile = run(async () => {
  const view = app.diff, ctx = view?.blame
  if (!ctx || view?.fileView || !['staged', 'worktree', 'untracked'].includes(ctx.source)) return
  // Load the current working file, never the staged blob or a historical version.
  const result = await call<FileContent>('read_file', { repo: ctx.repo, path: ctx.path })
  if (!result.editable || !result.revision) throw new Error('该文件不是可编辑的 UTF-8 文本或文件过大')
  if (app.repo !== ctx.repo || app.diff !== view) return
  app.activeKey = 'file:' + ctx.repo + ':' + ctx.path
  showRepoFile(ctx.repo, ctx.path, result)
  beginRepoFileEdit()
})

export const saveRepoFile = run(async () => {
  const key = app.activeKey, view = app.diff, draft = app.fileDrafts.get(key)
  if (!view?.fileView || !view.blame || !draft) return
  const { repo, path } = view.blame
  const result = await call<{ file: FileContent; snapshot: Snapshot }>('write_file', { repo, path, revision: draft.revision, content: draft.content })
  app.fileDrafts.delete(key)
  updateRepo(result.snapshot)
  if (app.repo === repo && app.activeKey === key) showRepoFile(repo, path, result.file)
  notice('已保存 ' + path, true)
})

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
    if (draft.tree !== app.state.tree || draft.head !== app.state.head || draft.branch !== app.state.branch) {
      await load()
      throw new Error('暂存区或当前分支已变，请重新生成')
    }
    app.message = draft.message
    app.generatedMessage = { message: draft.message, repo: app.repo, tree: draft.tree, head: draft.head, branch: draft.branch }
  } finally {
    app.generatingMessage = false
  }
})

export const commit = run(async () => {
  const s = app.state
  if (!s) throw new Error('请先选择仓库')
  if (!s.staged) throw new Error('暂存区为空，无法提交')
  if (!app.message.trim()) throw new Error('请输入提交信息或先生成')
  render(await call('commit', { tree: s.tree, head: s.head, branch: s.branch, message: app.message }))
  app.message = ''
  app.generatedMessage = null
  notice('提交成功', true)
})

export const stash = run(async () => {
  if (!app.state?.files.length) throw new Error('工作区没有改动，无需储藏')
  const answer = await ask('储藏全部改动\n把工作区和暂存区的全部改动（包括未跟踪的新文件）存起来，工作区恢复干净。可以给这次储藏写个说明，之后在「弹出」里更容易认出它。', '储藏', [
    { label: '储藏说明（可不填）', placeholder: '例如：切需求前的临时改动' },
  ])
  if (!answer) return
  const message = answer[0]
  const result = await call('stash', message ? { message } : {})
  clearDiff(); render(result)
  notice('已储藏全部改动' + (message ? '「' + message + '」' : '') + '，工作区已恢复干净（共 ' + result.stashCount + ' 条储藏）', true)
})

export const stashFile = run(async (path: string) => {
  const result = await call('stash_file', { path })
  if (app.activeKey === 'staged:' + path || app.activeKey === 'unstaged:' + path) clearDiff()
  render(result)
  notice('已储藏 ' + path + ' 的改动（共 ' + result.stashCount + ' 条储藏）', true)
})

export const stashPop = run(async (entry: Snapshot['stashes'][number]) => {
  const result = await call('stash_pop', { ref: entry.ref, hash: entry.hash })
  clearDiff(); render(result)
  if (result.popConflict) notice('弹出时有冲突：冲突文件已标在「合并冲突」里，点开文件逐处选择保留哪边，再点 ✓ 标记已解决。这条储藏没有删除，解决后可以手动删掉')
  else notice('已弹出 ' + entry.ref + (result.stashCount ? '，还剩 ' + result.stashCount + ' 条' : ''), true)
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
    const exists = localNames.has(local)
    items.push({ value: 'remote:' + r.name, label: r.name, group: '远端分支',
      sub: [exists ? '已有同名本地分支' : '', r.author, shortDate(r.date)].filter(Boolean).join(' · '),
      disabled: exists, title: exists ? '已有同名本地分支，仍可编辑或删除此远端分支' : '检出为本地跟踪分支' })
  }
  return items
}

export function branchActions(s: Snapshot | null, item: DdItem): DdButton[] {
  if (!s) return []
  const unavailable = app.busy || app.repoTasks.has(s.path)
  if (item.value.startsWith('remote:')) {
    const branch = s.remoteBranches.find(r => 'remote:' + r.name === item.value)
    if (!branch) return []
    const busy = unavailable || [...app.tasks.values()].includes(s.path)
    return [
      { label: '编辑', title: '重命名远端分支 ' + branch.name, disabled: busy,
        onClick: () => editRemoteBranch(s, branch) },
      { label: '删除', cls: 'g-reset', title: '删除远端服务器上的分支 ' + branch.name,
        disabled: busy, onClick: () => deleteRemoteBranch(s, branch) },
    ]
  }
  const b = s.branches.find(branch => branch.name === item.value)
  if (!b) return []
  const branchUnavailable = unavailable || !!b.elsewhere
  return [
    { label: '编辑', disabled: branchUnavailable, title: '重命名本地分支 ' + b.name, onClick: () => editBranch(s, b.name) },
    { label: '删除', cls: 'g-reset', disabled: branchUnavailable || b.current,
      title: b.current ? '请先切换到其他分支' : '删除本地分支 ' + b.name,
      onClick: () => deleteBranch(s, b.name) },
  ]
}

export function addBranchButton(s: Snapshot): DdButton {
  return {
    label: '添加本地分支',
    disabled: app.busy || app.repoTasks.has(s.path) || !s.head,
    title: s.head ? '从当前提交创建本地分支' : '请先完成首次提交',
    onClick: () => createBranch(s),
  }
}

const createBranch = run(async (s: Snapshot) => {
  const values = await ask('添加 ' + baseName(s.path) + ' 的本地分支'
    + '\n基于当前提交 ' + (s.branch || 'HEAD') + ' · ' + s.head.slice(0, 7) + ' 创建分支。',
    '创建', [
      { label: '分支名称', placeholder: '例如 feature/new-feature' },
      { label: '创建后切换到新分支', value: 'false', checkbox: true },
    ])
  if (!values) return
  const checkout = values[1] === 'true'
  const result = await call('create_branch', {
    repo: s.path, name: values[0], branch: s.branch, head: s.head, checkout,
  })
  if (checkout && app.repo === s.path) clearDiff()
  updateRepo(result)
  notice('已创建本地分支 ' + values[0] + (checkout ? '，并切换到该分支' : ''), true)
})

const editBranch = run(async (s: Snapshot, name: string) => {
  const values = await ask('编辑 ' + baseName(s.path) + ' 的本地分支', '保存', [{ label: '分支名称', value: name }])
  if (!values || values[0] === name) return
  const result = await call('rename_branch', { repo: s.path, name, newName: values[0] })
  updateRepo(result)
  notice('已将分支 ' + name + ' 重命名为 ' + values[0], true)
})

const deleteBranch = run(async (s: Snapshot, name: string) => {
  if (!await ask('删除 ' + baseName(s.path) + ' 的本地分支？\n' + name
    + '\n将执行 git branch -d，仅删除已合并的本地分支。', '确认删除')) return
  updateRepo(await call('delete_branch', { repo: s.path, name }))
  notice('已删除本地分支 ' + name, true)
})

const editRemoteBranch = run(async (s: Snapshot, branch: RemoteBranch) => {
  const remote = [...s.remotes].sort((a, b) => b.length - a.length).find(r => branch.name.startsWith(r + '/'))
  if (!remote) throw new Error('远端不存在，请刷新')
  const name = branch.name.slice(remote.length + 1)
  const values = await ask('编辑远端分支 ' + branch.name
    + '\n将在远端原子地创建新名称并删除旧名称，同时更新关联的本地跟踪设置。默认或受保护分支的删除权限由远端服务器控制。',
    '确认改名', [{ label: '新的分支名称', value: name }])
  if (!values || values[0] === name) return
  updateRepo(await call('rename_remote_branch', { repo: s.path, name: branch.name, hash: branch.hash, newName: values[0] }))
  notice('远端分支已重命名为 ' + remote + '/' + values[0], true)
})

const deleteRemoteBranch = run(async (s: Snapshot, branch: RemoteBranch) => {
  if (!await ask('删除远端分支 ' + branch.name + '？\n'
    + '将删除服务器上的此分支，并取消本机关联分支的跟踪设置。其他本地分支仍然保留。远端独有的提交可能丢失。',
    '确认删除')) return
  updateRepo(await call('delete_remote_branch', { repo: s.path, name: branch.name, hash: branch.hash }))
  notice('已删除远端分支 ' + branch.name, true)
})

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

export const switchBranch = (value: string) => run(async () => {
  const s = app.state
  if (!s || !value || value === s.branch) return
  if (value.startsWith('remote:')) {
    const ref = value.slice(7)
    render(await call('checkout_remote', { ref }))
  } else {
    const target = s.branches.find(b => b.name === value)
    if (target?.elsewhere) throw new Error('该分支已在另一个工作树中检出：' + target.elsewhere)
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
  const result = await call('checkout_commit', { commit: c.hash })
  clearDiff(); render(result)
  notice('正在查看 ' + c.short + ' 的代码' + (back ? '，看完点「回到 ' + back + '」' : ''), true)
})()

// 回滚: the work tree takes the files of this commit; HEAD stays, so the difference shows
// up as changes and committing it adds a new commit on top.
export const rollback = (c: { hash: string; short: string; title: string }) => run(async () => {
  const s = app.state
  if (!s?.branch) throw new Error('请先回到分支再回滚')
  if (s.files.length) throw new Error('工作区有未提交的改动，请先提交或储藏，再回滚')
  if (!await ask(
    `将 ${repoName()} 的 ${s.branch} 分支回滚到此版本？\n${c.short} · ${c.title}\n`
    + `将执行 git restore --source ${c.short} --worktree -- .，把工作区恢复到该版本，产生待提交的更改，保留当前分支提交历史。`,
    '确认回滚',
  )) return
  if (app.repo !== s.path) throw new Error('当前仓库已变化，请重新选择提交')
  const result = await call('rollback', { repo: s.path, commit: c.hash, branch: s.branch, head: s.head })
  clearDiff(); render(result)
  const done = result.rolledBack
  notice(done.files ? '已回滚到 ' + done.commit + '，产生 ' + done.files + ' 个文件的更改，确认后提交即可'
    : done.commit + ' 的代码和当前提交一致，没有产生更改', true)
})()

export const resetHard = (c: { hash: string; short: string; title: string }) => run(async () => {
  const s = app.state
  if (!s?.branch) throw new Error('请先回到分支再重置')
  if (!await ask(
    `重置 ${repoName()} 的 ${s.branch} 分支到此版本？\n${c.short} · ${c.title}\n`
    + `将执行 git reset --hard ${c.short}，移动当前分支指针，丢弃已暂存及未暂存的跟踪文件改动。阻碍目标文件恢复的未跟踪文件也可能被删除。重置后，目标版本之后的部分提交记录可能从当前分支历史中丢失。此操作仅影响本地仓库。`,
    '确认重置',
  )) return
  if (app.repo !== s.path) throw new Error('当前仓库已变化，请重新选择提交')
  const result = await call('reset_hard', {
    repo: s.path, commit: c.hash, branch: s.branch, head: s.head, workspaceVersion: s.workspaceVersion,
  })
  app.openCommits.clear()
  clearDiff(); render(result)
  notice('已将 ' + s.branch + ' 重置到 ' + c.short, true)
})()

/* ---------- merges and conflicts ---------- */
export function mergeMessage(m: any) {
  if (m.mode === 'conflict') return `正在把 ${m.source} 合并到 ${m.into}：${m.conflicts} 个文件有冲突。在「更改」里点开冲突文件，逐处选择保留哪边，全部解决后点「完成合并」`
  return !m.count ? `${m.into} 已包含 ${m.source} 的全部提交，无需合并`
    : m.mode === 'fast-forward' ? `已把 ${m.source} 合并到 ${m.into}（快进 ${m.count} 个提交）`
    : `已把 ${m.source} 合并到 ${m.into}（${m.count} 个提交，生成了合并提交）`
}

// 拉取 when the branch and its upstream have diverged: merge the upstream into it instead.
async function mergeUpstream(result: any) {
  const d = result.diverged
  const merged = await call('sync_branch', {
    kind: 'remote', source: d.upstream, branch: d.branch, repo: result.path, allowConflicts: true,
  })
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
      if (result) updateRepo(result)
      if (message) notice(prefix() + message, !warn)
    } catch (e) {
      notice(prefix() + (e as Error).message)
    } finally {
      app.tasks.delete(id)
    }
  }
}

export function pushMessage(pushed: Pushed[]) {
  const ok = pushed.filter(p => p.ok).map(p => p.branch ? p.remote + '/' + p.branch : p.remote)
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
  const result = await call('pull', { remote: app.state.remote, branch: app.state.branch })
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

export const forcePush = background('force-push', async () => {
  const s = app.state!
  const remote = app.remote
  const targetBranch = s.pushBranch || s.branch
  if (!s.branch || !s.head || !s.remotes.includes(remote)) throw new Error('请先选择分支和远端')
  if (!await ask(
    `强推 ${baseName(s.path)} 的 ${s.branch} 分支？\n目标：${remote}/${targetBranch}\n`
    + `将执行 git push --force ${remote} ${s.branch}:${targetBranch}，覆盖远端目标分支的提交历史，远端独有的提交可能丢失。`,
    '确认强推',
  )) return {}
  if (app.repo !== s.path) throw new Error('当前仓库已变化，请重新确认强推')
  const result = await call('force_push', { repo: s.path, remote, branch: s.branch, head: s.head, targetBranch })
  return { result, message: `已强推到 ${remote}/${targetBranch}` }
})

// 全自动推送: stage everything, commit with the typed message or an AI draft, then push the
// current branch to every remote.
export const autoPush = background('push', async () => {
  const state = app.state!
  if (!state.branch) throw new Error('请先检出一个分支')
  if (state.files.some(isConflict)) throw new Error('有未解决的冲突，请先处理再推送')
  const repo = app.repo
  const typed = app.message.trim()
  const generated = app.generatedMessage
  // A previously generated message covers the then-staged tree, not further edits.
  const message = generated && typed === generated.message && (state.truncated || state.files.some(hasUnstaged))
    ? '' : typed
  const result = await call('repo_push', { repo, branch: state.branch, head: state.head, allRemotes: true, message })
  if (result.committed && app.repo === repo) {
    app.message = ''
    app.generatedMessage = null
  }
  const pushed = pushMessage(result.pushed)
  const committed = result.committed ? '已提交「' + result.committed.message + '」\n' : ''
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
export interface RepoAction { key: string; label: string; op: string; title: string; batch?: boolean; batchLabel?: string }
export const REPO_ACTIONS: RepoAction[] = [
  { key: 'fetch', label: '检查更新', op: 'repo_fetch', batch: true,
    title: '检查更新（git fetch）：从所有远端下载最新的提交和分支信息，只更新远端分支记录，不改本地分支和工作区' },
  { key: 'sync', label: '拉取', op: 'repo_sync', batch: true,
    title: '拉取：检查当前分支跟踪的远端有没有更新，并把当前分支快进到远端（只快进，分叉或会覆盖未提交改动时拒绝）' },
  { key: 'push', label: '全自动推送', batchLabel: '全部推送', op: 'repo_push', batch: true,
    title: '全自动推送：暂存全部改动，用 AI 生成提交信息并提交，再推送到当前分支配置的跟踪远端和目标分支（未配置时使用 origin 和本地分支名）。AI 生成会将暂存区差异发送给当前 Agent 或已配置的自定义 API' },
  { key: 'bump', label: '升级版本号', op: 'bump_version',
    title: '升级版本号：检查远端更新后，读取最近更新的 10 个分支里根目录或 desktop/package.json 的 version，取最大的版本把最后一位加 1，并同步对应 lockfile（不提交）' },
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
    return p.ok ? { message: head + `，已推送到 ${p.remote}/${p.branch || r.pushBranch || r.branch}` } : { message: head + `，推送到 ${p.remote} 失败：${p.message}`, warn: true }
  }
  const b = r.bumped
  const list = b.checked.map((c: any) => c.branch + ' ' + c.version).join('、')
  return { message: `${name}：版本号 ${b.from || '（无）'} → ${b.to}（最新是 ${b.source} 的 ${b.latest}，已写入 ${b.file || 'package.json'}，未提交）\n读取的分支：${list || '无'}` }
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
  let op: string, args: Record<string, unknown>
  if (mode === 'switch') {
    if (item.value.startsWith('remote:')) {
      const ref = item.value.slice(7)
      op = 'checkout_remote'; args = { ref }
    } else {
      op = 'checkout'; args = { branch: item.value }
    }
  } else {
    const at = item.value.indexOf(':')
    const kind = item.value.slice(0, at), source = item.value.slice(at + 1)
    op = 'sync_branch'; args = { kind, source, branch: snap.branch, allowConflicts: true }
  }
  app.repoTasks.set(path, mode)
  try {
    const result = await call(op, { repo: path, ...args })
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
  fields.unshift({ label: '远端名称', value: name || (s.remotes.includes('origin') ? '' : 'origin'), placeholder: 'origin' })
  const values = await ask(name ? '编辑远端 ' + name : '添加远端仓库', '保存', fields)
  if (!values) return
  const [remote, url] = values
  if (app.repo !== s.path) throw new Error('当前仓库已变化，请重新操作')
  const result = await call('set_remote', { repo: s.path, name: remote, url, oldName: name })
  render(result)
  app.remote = result.remoteSet.name
  notice((result.remoteSet.mode === 'added' ? '已添加远端 ' : '已更新远端 ') + result.remoteSet.name + ' → ' + result.remoteSet.url, true)
})()


export const deleteRemote = run(async (name: string) => {
  const s = app.state
  if (!s || !s.remotes.includes(name)) return
  if (!await ask('删除远端 ' + name + '？\n' + (s.remoteUrls[name] || '')
    + '\n将执行 git remote remove，移除本地远端配置和对应的远端跟踪记录。服务器上的仓库和分支仍然存在。', '确认删除')) return
  if (app.repo !== s.path) throw new Error('当前仓库已变化，请重新操作')
  render(await call('remove_remote', { repo: s.path, name }))
  notice('已删除远端 ' + name, true)
})
