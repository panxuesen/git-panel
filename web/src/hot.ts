/* Background loops started once the page is up:
   - follow the project of the foreground Claude / Codex / DeepSeek Harness window (watch_project long-poll);
   - hot reload (热更新): the server reports the built page's mtime and its own start time. When
     the page was rebuilt, or the server restarted after server.py changed, the page reloads
     itself, but only while idle: no task running, no dialog or dropdown open, nothing being
     typed. What is on screen (repository, scope, expanded commits,
     the open diff, scroll positions, the typed commit message) is saved to sessionStorage
     first and put back after the reload. */
import { clearDiff, detail, load, loadConflict, openRepoFile, refreshRepos, render, showConflict } from './actions'
import { sessionPrefs } from './lib/storage'
import { app, call, notice, run } from './store'
import { askState } from './ui/ask'
import { dd } from './ui/dropdown'
import { modalStack } from './ui/modal'
import { contextMenu } from './ui/contextMenu'

/* ---------- follow the foreground project ---------- */
let tracking = false
async function checkProject() {
  const mode = app.followSource
  if (tracking || app.busy || app.scopeMode === 'recent' || (app.scopeMode !== 'follow' && mode !== 'auto')) return
  if (mode === 'codex' && app.codexProject) return
  tracking = true
  const currentScope = app.scope
  const scopeMode = app.scopeMode
  const watchingAll = scopeMode !== 'follow'
  const previous: (string | null)[] = [app.scope?.source ?? null]
  if (!watchingAll) previous.push(app.scope?.project || app.scope?.reason || null)
  try {
    const result = await call('watch_project', { previous, all: watchingAll })
    if (!result || app.busy || app.scope !== currentScope
        || app.scopeMode !== scopeMode || mode !== app.followSource || (mode === 'codex' && app.codexProject)) return
    if (watchingAll) app.scope = { ...app.scope!, source: result.context.source }
    else await run(() => refreshRepos(result))()
  } catch (_) {
    // Keep the rendered project if a status check fails temporarily.
  } finally { tracking = false }
}

/* ---------- live repository status ---------- */
let statusWatching = false
let statusTimer = 0
function scheduleStatus(delay = 350) {
  window.clearTimeout(statusTimer)
  statusTimer = window.setTimeout(watchStatus, delay)
}
async function watchStatus() {
  window.clearTimeout(statusTimer)
  if (statusWatching) return
  const repo = app.repo
  const version = app.state?.workspaceVersion
  if (!repo || !version || app.busy || document.hidden) {
    scheduleStatus()
    return
  }
  statusWatching = true
  try {
    const result = await call('watch_status', { repo, previous: version })
    if (!result || app.busy || document.hidden || app.repo !== repo || app.state?.workspaceVersion !== version) return
    const active = app.activeKey
    const openFile = active.startsWith('file:' + repo + ':') ? active.slice(('file:' + repo + ':').length) : ''
    const working = app.diff?.blame && app.diff.blame.repo === repo && app.diff.blame.source !== 'commit' ? app.diff.blame : null
    const conflict = app.diff?.conflict
    render(result)
    const current = () => !app.busy && app.repo === repo && app.activeKey === active
      && app.state?.workspaceVersion === result.workspaceVersion
    if (openFile) await openRepoFile(repo, openFile)
    else if (working && result.files.some((file: any) => file.path === working.path)) {
      const file = result.files.find((entry: any) => entry.path === working.path)
      const staged = working.source === 'staged'
      const patch = await call('diff', { repo, path: working.path, staged })
      if (current()) {
        app.diff = {
          title: working.path,
          sub: staged ? '已暂存的更改' : file.code === '??' ? '新文件（未跟踪）' : '工作区更改',
          ...patch, blame: { ...working },
        }
      }
    } else if (conflict && result.files.some((file: any) => file.path === conflict.path)) {
      try {
        const view = await call('conflict_view', { repo, path: conflict.path })
        if (current()) showConflict(view)
      } catch (_) { if (current()) clearDiff() }
    } else if (active && !active.startsWith('commit:') && current()) clearDiff()
    window.dispatchEvent(new CustomEvent('git-panel:workspace-change', { detail: { repo } }))
  } catch (_) {
    // The server may be restarting or the repository may disappear temporarily.
  } finally {
    statusWatching = false
    scheduleStatus(100)
  }
}

/* ---------- hot reload ---------- */
const HOT_KEY = 'git-panel-hot-state'
let hotVersion: { page: string; boot: number } | null = null
let hotTimer = 0
const SCROLLERS = ['repo-list', 'files', 'history', 'diff-view']

function hotIdle() {
  if (app.fileDrafts.size || app.busy || app.tasks.size || app.repoTasks.size || askState.open || dd.config || contextMenu.open || modalStack.length) return false
  const a = document.activeElement as HTMLInputElement | null
  // Typing in the filter or the message box: wait until focus leaves it.
  if (a && a.matches('textarea, input:not([type=hidden])') && a.value) return false
  return true
}

function hotSave() {
  const scrolls: Record<string, number> = {}
  for (const id of SCROLLERS) scrolls[id] = document.getElementById(id)?.scrollTop || 0
  const d = app.diff
  sessionPrefs.setItem(HOT_KEY, JSON.stringify({
    at: Date.now(), repo: app.repo, scopeMode: app.scopeMode, message: app.message, filter: app.filter,
    generatedMessage: app.generatedMessage,
    open: [...app.openCommits.keys()], activeKey: app.activeKey, scrolls, pageY: scrollY,
    diff: d && !d.conflict && d.blame ? { kind: app.activeKey.split(':')[0], path: d.blame.path, blame: d.blame } : null,
    conflict: d?.conflict?.path || '',
    file: app.activeKey.startsWith('file:' + app.repo + ':') ? app.activeKey.slice(('file:' + app.repo + ':').length) : '',
  }))
}

async function hotRestore() {
  const raw = sessionPrefs.getItem(HOT_KEY)
  sessionPrefs.removeItem(HOT_KEY)
  if (!raw) return false
  let s: any
  try { s = JSON.parse(raw) } catch (_) { return false }
  if (Date.now() - s.at > 60000) return false   // only right after a hot reload
  app.scopeMode = s.scopeMode === 'project' && !app.plan ? 'follow'
    : s.scopeMode === 'recent' && !app.recentProject ? 'follow' : s.scopeMode || 'follow'
  try { await refreshRepos() } catch (e) {
    if (app.scopeMode !== 'recent') throw e
    app.scopeMode = 'follow'
    app.recentProject = ''
    sessionPrefs.removeItem('git-panel-recent-project')
    await refreshRepos()
  }
  if (s.repo && app.repos.some(r => r.path === s.repo) && app.repo !== s.repo) { app.repo = s.repo; await load() }
  if (app.repo !== s.repo) return true
  app.message = s.message || ''
  app.generatedMessage = s.generatedMessage || null
  if (app.state) render(app.state)
  app.filter = s.filter || ''
  for (const h of s.open || []) { try { app.openCommits.set(h, await detail(h)) } catch (_) { /* gone */ } }
  try {
    if (s.file) await openRepoFile(app.repo, s.file)
    else if (s.conflict) await loadConflict(s.conflict)
    else if (s.diff?.blame?.source === 'commit') {
      const info = await detail(s.diff.blame.commit)
      const result = await call('commit_diff', { commit: info.hash, path: s.diff.path })
      app.activeKey = s.activeKey
      app.diff = { title: s.diff.path, sub: info.hash.slice(0, 7) + ' · ' + info.message.split('\n')[0], ...result, blame: s.diff.blame }
    } else if (s.diff) {
      const f = app.state?.files.find(x => x.path === s.diff.path)
      if (f) {
        const staged = s.diff.kind === 'staged'
        const result = await call('diff', { path: f.path, staged })
        app.activeKey = s.activeKey
        app.diff = { title: f.path, sub: staged ? '已暂存的更改' : f.code === '??' ? '新文件（未跟踪）' : '工作区更改', ...result, blame: s.diff.blame }
      }
    }
  } catch (_) { /* the file changed meanwhile: just leave the diff empty */ }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const [id, top] of Object.entries(s.scrolls || {})) {
      const el = document.getElementById(id)
      if (el) el.scrollTop = top as number
    }
    scrollTo(0, s.pageY || 0)
  }))
  return true
}

function hotReloadNow(reason: string) {
  clearTimeout(hotTimer)
  if (!hotIdle()) { hotTimer = window.setTimeout(() => hotReloadNow(reason), 400); return }
  hotSave()
  location.reload()
}

const SYNTAX_WARN = 'server.py 有语法错误，服务仍在用旧版本运行：'
async function hotCheck() {
  if (document.hidden && hotTimer) return
  let v: { page: string; boot: number; pending: string }
  try { v = await call('version') } catch (_) { return }  // server restarting: try again next tick
  if (!hotVersion) { hotVersion = v; return }
  if (v.pending) { if (app.notice.text !== SYNTAX_WARN + v.pending) notice(SYNTAX_WARN + v.pending) }
  else if (app.notice.text.startsWith(SYNTAX_WARN)) notice('')
  if (v.page !== '0' && v.page !== hotVersion.page) hotReloadNow('页面已更新')
  else if (v.boot !== hotVersion.boot) hotReloadNow('服务已重启')
}

export async function startBackground() {
  // After a hot reload put the previous view back; otherwise (or if that fails) load normally.
  let restored = false
  await run(async () => { restored = await hotRestore() })()
  if (!restored) await run(() => refreshRepos())()
  // In `npm run dev` Vite's own HMR replaces the page; only server restarts matter there.
  setInterval(hotCheck, 1000)
  hotCheck()
  setInterval(checkProject, 150)
  checkProject()
  watchStatus()
  addEventListener('focus', () => { checkProject(); watchStatus() })
  addEventListener('beforeunload', event => {
    if ([...app.fileDrafts.values()].some(d => d.content !== d.original)) { event.preventDefault(); event.returnValue = '' }
  })
  document.addEventListener('visibilitychange', () => { checkProject(); watchStatus() })
}
