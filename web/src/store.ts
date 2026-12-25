// Page state shared by every panel, the API call and the busy wrapper.
import { reactive } from 'vue'
import { prefs, sessionPrefs, readJson } from './lib/storage'
import { baseName } from './lib/format'
import type { CommitDetail, DiffView, FileClipboard, FileDraft, ProjectPlan, RecentProject, Repo, SavedPlan, Scope, Snapshot } from './lib/types'

export const app = reactive({
  state: null as Snapshot | null,     // the selected repository, in full
  scope: null as Scope | null,        // the project the panel follows
  repos: [] as Repo[],                // the repository list
  repo: '',                           // path of the selected repository
  scanRoots: readJson<string[] | null>('gp-scan-roots', null),
  scopeMode: 'follow' as 'follow' | 'all' | 'project' | 'recent',  // 跟随 agent / 跟随项目 (an imported plan) / 自定义扫描范围 / 最近打开
  plan: readJson<ProjectPlan | null>('gp-project-plan', null),   // the active requirement (跟随项目)
  plans: readJson<SavedPlan[]>('gp-project-plans', []),          // 需求列表: every imported requirement, newest first
  recentProjects: readJson<RecentProject[]>('gp-recent-projects', []),  // 最近打开: projects seen while following the agent, newest first
  recentProject: sessionPrefs.getItem('git-panel-recent-project') || '',  // the recent project being viewed
  fileClipboard: null as FileClipboard | null,  // copied/cut file-tree entries waiting to be pasted
  generatingMessage: false,
  busy: false,                        // a foreground action (run) is in progress
  followSource: sessionPrefs.getItem('git-panel-follow-source') || 'auto',
  codexProject: sessionPrefs.getItem('git-panel-codex-project-override') || '',
  codexProjects: [] as { id: string; name: string }[],
  filter: '',
  message: '',                        // the commit message box
  generatedMessage: null as null | { message: string; repo: string; tree: string; head: string; branch: string },
  notice: { text: '', ok: false },
  remote: '',                         // remote picked in the commit panel
  remoteFor: '',                      // repository that pick belongs to
  tasks: new Map<string, string>(),       // background remote task: button id -> repository path
  repoTasks: new Map<string, string>(),   // repository path -> action key running on it
  batch: { key: '', done: 0, total: 0 },
  activeKey: '',                      // marks the file row whose diff is open
  diff: null as DiffView | null,
  fileDrafts: new Map<string, FileDraft>(),
  // Default is 合并 (unified). Only a click on 并排 / 合并 is remembered.
  diffMode: (prefs.getItem('gp-diff-view') || 'unified') as 'unified' | 'split',
  openCommits: new Map<string, CommitDetail>(),  // hash -> detail (expanded rows)
  collapsed: new Set<string>(readJson<string[]>('gp-collapsed', [])),  // collapsed file groups
  panels: readJson<Record<string, boolean>>('gp-panels', {}),         // panel id -> open
  fetchingAll: false,
  scopeLoading: false,
})

// Not reactive: caches and the branch names the commit graph inferred (used by line blame).
export const detailCache = new Map<string, CommitDetail>()
export const graphBranch = { map: new Map<string, string>() }

// Earlier versions stored one imported plan; keep it as an entry of the 需求列表.
if (app.plan && !app.plans.some(p => p.input === app.plan!.input)) app.plans.unshift({ ...app.plan, savedAt: Date.now() })

export async function call<T = any>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Git-Panel': '1' },
    body: JSON.stringify({
      op, repo: app.repo, project: app.scope?.project, followSource: app.followSource,
      codexProject: app.codexProject, recentProject: app.scopeMode === 'recent' ? app.recentProject : undefined, ...args,
    }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body || body.error) throw new Error(body?.error || '工作台请求失败（HTTP ' + response.status + '）')
  return body.data
}

export function notice(text: string, ok = false) {
  app.notice = { text, ok }
}

// A foreground action: every other control is disabled until it finishes, and an error
// becomes the notice. Clicks while another one runs are ignored.
export function run<A extends unknown[], R>(fn: (...args: A) => R | Promise<R>) {
  return async (...args: A): Promise<R | undefined> => {
    if (app.busy) return
    app.busy = true
    notice('')
    try { return await fn(...args) }
    catch (e) { notice((e as Error).message) }
    finally { app.busy = false }
  }
}

export const repoName = () => baseName(app.state?.path || '')

export function savePanels() { prefs.setItem('gp-panels', JSON.stringify(app.panels)) }
export function saveCollapsed() { prefs.setItem('gp-collapsed', JSON.stringify([...app.collapsed])) }
