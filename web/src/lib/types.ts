// Shapes of what server.py returns. Only the fields the page reads are listed.
export interface FileEntry { code: string; path: string; old: string }
export interface TreeEntry { name: string; path: string; kind: 'dir' | 'file'; ignored?: boolean }
export interface FileContent { content: string; binary: boolean; tooLarge: boolean; size: number; editable: boolean; revision?: string }
export interface FileDraft { content: string; original: string; revision: string }
export interface Branch {
  name: string; upstream: string; upstreamRef: string; remote: string; track: string
  current: boolean; elsewhere: string; date: string
}
export interface RemoteBranch { name: string; date: string; author: string; hash: string }
export interface Commit { hash: string; parents: string[]; short: string; refs: string; title: string; author: string; date: string }
export interface Identity {
  name: string; nameScope: string; nameDefault: string
  email: string; emailScope: string; emailDefault: string
}
export interface Summary {
  path: string; branch: string; upstream: string; remote: string
  ahead: number; behind: number; changes: number
}
export interface Snapshot extends Summary {
  workspaceVersion: string
  pushBranch: string
  status: string
  files: FileEntry[]
  truncated: boolean
  branches: Branch[]
  remoteBranches: RemoteBranch[]
  remotes: string[]
  remoteUrls: Record<string, string>
  identity: Identity
  stashCount: number
  stashes: { ref: string; hash: string; date: string; message: string }[]
  head: string
  detachedFrom: { name: string; hash: string } | null
  merging: { head: string; message: string } | null
  history: Commit[]
  staged: string
  tree: string
  // Extra fields some operations add (pushed, committed, merged, synced, bumped, ...).
  [extra: string]: any
}
// A repository row: a summary, or a full snapshot once it has been loaded.
export type Repo = Summary & Partial<Snapshot>
export interface Scope {
  project: string | null; name?: string; source?: string; manual?: boolean
  all?: boolean; plan?: PlanMatch; scanRoots?: string[]; reason?: string; id?: string; session?: string
}
// A project that appeared while following the agent (最近打开).
export interface RecentProject { path: string; name: string; source: string; at: number }
// File-tree entries copied or cut in the panel, waiting to be pasted.
export interface FileClipboard { repo: string; paths: string[]; cut: boolean }
// An imported release plan (项目), and what the scan matched it to.
export type ServiceKind = 'frontend' | 'backend'
export interface PlanGroup {
  module: string; code: string; name: string; branch: string
  services: { name: string; kind: ServiceKind }[]
}
export interface ProjectPlan { title: string; groups: PlanGroup[]; kind: 'all' | ServiceKind; input: string }
// A requirement in the 需求列表: an imported plan plus when it was imported and how many repositories it matched.
export interface SavedPlan extends ProjectPlan { savedAt: number; matched?: number }
export interface PlanRepo {
  name: string; kinds: ServiceKind[]; branches: string[]; modules: string[]; codes: string[]; titles: string[]
  switched?: boolean; stashed?: boolean; error?: string
}
export interface PlanMatch { repos: Record<string, PlanRepo>; missing: string[] }
export interface CommitFile { status: string; path: string; old: string; add: number | null; del: number | null }
export interface CommitDetail {
  hash: string; author: string; email: string; date: string; committer: string; committed: string
  refs: string; message: string; parents: string[]; files: CommitFile[]
  additions: number; deletions: number; web: string
}
export interface BlameCtx { source: string; path: string; repo: string; commit?: string; revision?: string }
export interface ConflictSegment {
  type: 'text' | 'conflict'; line: number; lines: string[]; index: number
  ours: string[]; theirs: string[]; base: string[] | null
  oursLabel: string; theirsLabel: string; baseLabel: string
}
export interface ConflictView {
  path: string; code: string; exists: boolean; binary: boolean; sha: string
  segments: ConflictSegment[]; blocks: number
}
// What the 差异 panel shows: a patch, or a conflicted file.
export interface DiffView {
  title: string; sub?: string
  patch?: string; partial?: boolean; binary?: boolean; tooLarge?: boolean
  content?: string; fileView?: boolean; size?: number; editable?: boolean; revision?: string
  blame?: BlameCtx
  conflict?: ConflictView
}
export interface Pushed { remote: string; branch?: string; ok: boolean; message: string }
