<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, reactive, ref } from 'vue'
import { clearDiff, copyRepoEntry, createRepoEntry, deleteRepoEntry, initRepo, listRepoDir, openRepoFile, pasteRepoEntries, renameRepoEntry, REPO_ACTIONS, revealInFolder, runBatch, runRepoAction, selectRepo, type RepoAction } from '../actions'
import { baseName } from '../lib/format'
import type { Repo, TreeEntry } from '../lib/types'
import { app } from '../store'
import { openContextMenu, type ContextMenuItem } from '../ui/contextMenu'
import { closeDropdown, dd, ddIsOpen, moveDropdownAnchor, openDropdown, type DdConfig } from '../ui/dropdown'
import { usePanel } from '../ui/panel'
import { colDrag, onColDragEnd } from '../ui/colDrag'
import { openRepoPicker, picker, pickerOpen, PICKERS } from '../ui/repoPicker'
import RepoTree from './RepoTree.vue'
import { openTerminal } from '../ui/terminal'

const { open, toggle } = usePanel('repo')
const list = ref<HTMLElement>()

/* ---------- 项目: what the imported plan says about a repository ---------- */
const KIND = { frontend: '前端', backend: '后端' }
const planOf = (r: Repo) => app.scope?.plan?.repos[r.path]
function planText(r: Repo) {
  const p = planOf(r)
  return p ? [p.name.toLowerCase() === baseName(r.path).toLowerCase() ? '' : p.name, p.titles.join(' / ') || app.plan?.title, p.modules.join(' / '), p.kinds.map(k => KIND[k]).join(' / '), p.codes.join(' / ')].filter(Boolean).join(' · ') : ''
}
const offBranch = (r: Repo) => { const p = planOf(r); return !!p && !p.branches.includes(r.branch) }

const shown = computed(() => {
  const q = app.filter.toLowerCase().trim()
  return app.repos.filter(r => (r.path + ' ' + r.branch + ' ' + planText(r)).toLowerCase().includes(q))
})
const showInit = computed(() => !app.repos.length && !app.scope?.all && !!app.scope?.project && !app.filter.trim())

const scopeText = computed(() => {
  const s = app.scope
  if (!s) return ''
  if (s.plan) return '项目 · ' + (app.plan?.title || '未命名') + ({ all: '', frontend: ' · 前端', backend: ' · 后端' })[app.plan?.kind || 'all']
    + (app.repos.length ? '' : ' · 扫描范围内没有找到对应仓库')
  if (s.all) return s.scanRoots?.length ? '自定义扫描范围' : '尚未设置扫描范围，请点击「设置扫描范围」'
  if (s.source === '最近打开' && s.project) return '最近打开 · ' + s.name
  if (s.source === '本机' && s.project) return '本机项目 · ' + s.name
  if (s.project) return (s.source || 'Claude') + (s.manual ? ' 指定项目 · ' : ' 当前项目 · ') + s.name
  if (s.reason === 'no-foreground-agent') return '请激活 Claude、Codex 或 DeepSeek Harness 窗口'
  if (s.reason === 'permission') return '未获辅助功能权限，无法读取当前项目'
  if (s.source === 'DSH') return ({
    'no-session': '未找到 DeepSeek Harness 会话，请先在 DeepSeek Harness 中打开项目',
    'unavailable': '无法读取 DeepSeek Harness 会话信息',
  } as Record<string, string>)[s.reason || ''] || '暂时无法识别 DeepSeek Harness 当前会话'
  if (s.source === 'WorkBuddy') return ({
    'no-session': '未找到 WorkBuddy 会话，请先在 WorkBuddy 中打开项目',
    'unavailable': '无法读取 WorkBuddy 会话信息',
  } as Record<string, string>)[s.reason || ''] || '暂时无法识别 WorkBuddy 当前会话'
  if (s.source === 'Codex') return ({
    'no-project': '当前 Codex 聊天没有关联本地项目或 Git 仓库',
    'invalid-project': '手选的 Codex 项目已不可用',
  } as Record<string, string>)[s.reason || ''] || '暂时无法识别 Codex 当前聊天，可手动选择项目'
  return '未检测到唯一的本地项目'
})

const changesOf = (r: Repo) => r.changes ?? r.files?.length ?? 0

/* ---------- repository file trees ---------- */
type TreeState = { open: Set<string>; loaded: Set<string>; loading: Set<string>; entries: Map<string, TreeEntry[]>; error: Map<string, string> }
const trees = reactive(new Map<string, TreeState>())
function treeFor(repo: string) {
  let tree = trees.get(repo)
  if (!tree) {
    tree = reactive({ open: new Set<string>(), loaded: new Set<string>(), loading: new Set<string>(), entries: new Map<string, TreeEntry[]>(), error: new Map<string, string>() }) as TreeState
    trees.set(repo, tree)
  }
  return tree
}
function childEntries(repo: string, path: string) { return treeFor(repo).entries.get(path) || [] }
async function toggleTree(r: Repo) {
  const tree = treeFor(r.path)
  if (app.repo !== r.path) {
    await selectRepo(r.path)
    if (app.repo !== r.path || app.state?.path !== r.path) return
  } else if (tree.open.has('')) { tree.open.delete(''); return }
  tree.open.add('')
  if (!tree.loaded.has('')) await loadDir(r.path, '')
}
async function toggleDir(repo: string, path: string) {
  const tree = treeFor(repo)
  if (tree.open.has(path)) { tree.open.delete(path); return }
  tree.open.add(path)
  if (!tree.loaded.has(path)) await loadDir(repo, path)
}
async function loadDir(repo: string, path: string) {
  const tree = treeFor(repo)
  if (tree.loading.has(path)) return
  tree.loading.add(path); tree.error.delete(path)
  try {
    const entries = await listRepoDir(repo, path)
    if (tree.loading.has(path)) { tree.entries.set(path, entries); tree.loaded.add(path) }
  } catch (e) { if (tree.loading.has(path)) tree.error.set(path, (e as Error).message) }
  finally { tree.loading.delete(path) }
}
async function viewFile(repo: string, path: string) {
  if (app.busy) return
  try {
    if (app.repo !== repo) await selectRepo(repo)
    if (app.repo === repo && app.state?.path === repo) await openRepoFile(repo, path)
  } catch (e) { app.notice = { text: (e as Error).message, ok: false } }
}
async function refreshOpenTrees(event: Event) {
  const repo = (event as CustomEvent<{ repo: string }>).detail.repo
  const tree = trees.get(repo)
  if (!tree) return
  const paths = [...tree.open].filter(path => tree.loaded.has(path))
  await Promise.all(paths.map(path => loadDir(repo, path)))
}

/* ---------- file-tree operations ---------- */
function remapSet(set: Set<string>, oldPath: string, newPath: string | null) {
  const next = new Set<string>()
  for (const key of set) {
    if (key === oldPath || key.startsWith(oldPath + '/')) {
      if (newPath !== null) next.add(newPath + key.slice(oldPath.length))
    } else next.add(key)
  }
  set.clear()
  for (const key of next) set.add(key)
}
function remapKeys<V>(map: Map<string, V>, oldPath: string, newPath: string | null) {
  const next = new Map<string, V>()
  for (const [key, value] of map) {
    if (key === oldPath || key.startsWith(oldPath + '/')) {
      if (newPath !== null) next.set(newPath + key.slice(oldPath.length), value)
    } else next.set(key, value)
  }
  map.clear()
  for (const [key, value] of next) map.set(key, value)
}
function remapTree(repo: string, oldPath: string, newPath: string | null) {
  const tree = trees.get(repo)
  if (!tree) return
  remapSet(tree.open, oldPath, newPath)
  remapSet(tree.loaded, oldPath, newPath)
  // Pending reads still belong to the old paths. Do not leave the new path loading forever.
  remapSet(tree.loading, oldPath, null)
  if (newPath !== null) {
    for (const [path, entries] of tree.entries) {
      if (path === oldPath || path.startsWith(oldPath + '/')) {
        tree.entries.set(path, entries.map(entry => ({ ...entry, path: newPath + entry.path.slice(oldPath.length) })))
      }
    }
  }
  remapKeys(tree.entries, oldPath, newPath)
  remapKeys(tree.error, oldPath, newPath)
  if (newPath !== null) {
    for (const path of tree.open) {
      if ((path === newPath || path.startsWith(newPath + '/')) && !tree.loaded.has(path)) void loadDir(repo, path)
    }
  }
}
async function reloadParent(repo: string, path: string) {
  const tree = trees.get(repo)
  if (!tree) return
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  if (parent === '') {
    if (tree.open.has('')) await loadDir(repo, '')
  } else if (tree.open.has(parent) || tree.loaded.has(parent)) {
    await loadDir(repo, parent)
  }
}
async function openAndReload(repo: string, path: string) {
  const tree = treeFor(repo)
  tree.open.add(path)
  await loadDir(repo, path)
}
function clearActiveFor(repo: string, path: string) {
  const prefix = 'file:' + repo + ':'
  if (!app.activeKey.startsWith(prefix)) return
  const active = app.activeKey.slice(prefix.length)
  if (active === path || active.startsWith(path + '/')) clearDiff()
}
async function newEntry(repo: string, parent: string, kind: 'file' | 'dir') {
  const result = await createRepoEntry(repo, parent, kind)
  if (!result) return
  await openAndReload(repo, parent)
}
async function renameEntry(repo: string, entry: TreeEntry) {
  const result = await renameRepoEntry(repo, entry.path, entry.name)
  if (!result) return
  remapTree(repo, entry.path, result.path)
  clearActiveFor(repo, entry.path)
  await reloadParent(repo, entry.path)
}
async function deleteEntry(repo: string, entry: TreeEntry) {
  const result = await deleteRepoEntry(repo, entry.path, entry.kind)
  if (!result) return
  remapTree(repo, entry.path, null)
  clearActiveFor(repo, entry.path)
  await reloadParent(repo, entry.path)
}
async function pasteEntry(repo: string, target: string) {
  const clip = app.fileClipboard
  if (!clip) return
  const result = await pasteRepoEntries(repo, target)
  if (!result) return
  if (clip.cut) {
    for (const source of clip.paths) {
      const name = source.split('/').at(-1) || source
      const dest = target ? target + '/' + name : name
      if (clip.repo === repo) remapTree(repo, source, dest)
      else remapTree(clip.repo, source, null)
      clearActiveFor(clip.repo, source)
      await reloadParent(clip.repo, source)
    }
  }
  await openAndReload(repo, target)
}
function pasteTitle() {
  const clip = app.fileClipboard
  return clip ? (clip.cut ? '移动 ' : '粘贴 ') + clip.paths.join('、') + ' 到这里' : '剪贴板为空'
}
function entryMenu(repo: string, entry: TreeEntry): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  if (entry.kind === 'dir') {
    items.push(
      { label: '在终端中打开', onClick: () => openTerminal(repo, entry.path) },
      { label: '新建文件', disabled: app.busy, onClick: () => newEntry(repo, entry.path, 'file') },
      { label: '新建文件夹', disabled: app.busy, onClick: () => newEntry(repo, entry.path, 'dir') },
      { label: '粘贴', disabled: app.busy || !app.fileClipboard, title: pasteTitle(), onClick: () => pasteEntry(repo, entry.path) },
      { label: '', divider: true },
    )
  }
  items.push(
    { label: '在文件夹中打开', title: entry.kind === 'dir' ? '在访达 / 资源管理器中打开这个文件夹' : '在访达 / 资源管理器中显示这个文件',
      onClick: () => revealInFolder(repo, entry.path, entry.kind) },
    { label: '', divider: true },
    { label: '重命名', disabled: app.busy, onClick: () => renameEntry(repo, entry) },
    { label: '复制', disabled: app.busy, onClick: () => copyRepoEntry(repo, entry.path) },
    { label: '剪切', disabled: app.busy, onClick: () => copyRepoEntry(repo, entry.path, true) },
    { label: '删除', danger: true, disabled: app.busy, onClick: () => deleteEntry(repo, entry) },
  )
  return items
}
function repoMenu(r: Repo): ContextMenuItem[] {
  return [
    { label: '在终端中打开', onClick: () => openTerminal(r.path) },
    { label: '新建文件', disabled: app.busy, onClick: () => newEntry(r.path, '', 'file') },
    { label: '新建文件夹', disabled: app.busy, onClick: () => newEntry(r.path, '', 'dir') },
    { label: '粘贴', disabled: app.busy || !app.fileClipboard, title: pasteTitle(), onClick: () => pasteEntry(r.path, '') },
    { label: '', divider: true },
    { label: '在文件夹中打开', title: '在访达 / 资源管理器中打开这个仓库文件夹', onClick: () => revealInFolder(r.path, '', 'dir') },
  ]
}
function openTreeMenu(repo: string, entry: TreeEntry, event: MouseEvent) {
  openContextMenu(event, entryMenu(repo, entry))
}
function openRepoMenu(event: MouseEvent, r: Repo) {
  openContextMenu(event, repoMenu(r))
}

/* ---------- row actions ---------- */
function onRepoAction(r: Repo, a: RepoAction) {
  if (app.repoTasks.has(r.path)) return
  runRepoAction(r, a)
}

/* ---------- batch actions for every listed repository ---------- */
const scopeLabel = computed(() => (app.scope?.plan ? '当前项目的全部仓库' : app.scope?.all ? '扫描范围内全部仓库' : '当前项目的全部仓库'))
function batchLabel(a: RepoAction) {
  if (app.batch.key === a.key) return `${a.label} ${app.batch.done}/${app.batch.total}`
  return a.batchLabel || '全部' + a.label
}
function onBatch(a: RepoAction) {
  if (app.batch.key) return
  runBatch(a)
}

/* ---------- row actions that do not fit: trailing ⋯ menu ----------
   The buttons stay on one line. When the column is too narrow, buttons are hidden from the
   end and listed in a ⋯ menu instead. A button that is running
   or has its branch list open is never hidden, and neither is one just picked from the menu,
   so its spinner / list stays visible on the row. Widths are measured once per
   label and state, so this stays fast with a hundred or more repositories. The `hidden`
   attributes are set here directly; the template never binds them. */
const force = { path: '', key: '' }
const widthCache = new Map<string, number>()
function fitRepoActions() {
  const rows = [...(list.value?.querySelectorAll<HTMLElement>('.repo-acts') || [])]
  if (!rows.length) return
  for (const acts of rows) for (const b of acts.children as HTMLCollectionOf<HTMLElement>) b.hidden = !!b.dataset.more
  const first = rows[0]
  const gap = parseFloat(getComputedStyle(first).columnGap) || 0
  const row = first.parentElement!, rs = getComputedStyle(row)
  const room = row.clientWidth - parseFloat(rs.paddingLeft) - parseFloat(rs.paddingRight)
  const widthOf = (b: HTMLElement) => {
    const id = b.textContent + '|' + b.className
    if (!widthCache.has(id)) widthCache.set(id, b.getBoundingClientRect().width)
    return widthCache.get(id)!
  }
  for (const acts of rows) {
    const more = acts.querySelector<HTMLElement>('[data-more]')!
    const buttons = [...acts.querySelectorAll<HTMLElement>('button[data-key]')]
    const widths = buttons.map(widthOf)
    const total = widths.reduce((a, w) => a + w, 0) + gap * (buttons.length - 1)
    if (total <= room + 0.5) continue
    more.hidden = false
    let used = total + gap + widthOf(more)
    const keep = (b: HTMLElement) => b.matches('.loading,[aria-expanded="true"]')
      || (force.path === acts.dataset.path && force.key === b.dataset.key)
    for (let i = buttons.length - 1; i >= 0 && used > room + 0.5; i--) {
      if (keep(buttons[i])) continue
      buttons[i].hidden = true
      used -= widths[i] + gap
    }
    // A picker whose list is open must stay anchored on a visible button.
    if (ddIsOpen('repo-picker') && picker.repo === acts.dataset.path && dd.anchor?.hidden) moveDropdownAnchor(more)
  }
}
onUpdated(fitRepoActions)
let frame = 0, lastWidth = 0
// During a column drag the rows keep their buttons (the overflow just clips) and are re-fitted
// once on release, so dragging does not re-layout every repository row on every frame.
const observer = new ResizeObserver(entries => {
  const w = Math.round(entries[0].contentRect.width)
  if (w === lastWidth || colDrag.active) return
  lastWidth = w
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; fitRepoActions() })
})
const offDragEnd = onColDragEnd(() => { lastWidth = Math.round(list.value?.clientWidth || 0); fitRepoActions() })
onMounted(() => {
  if (list.value) observer.observe(list.value)
  addEventListener('git-panel:workspace-change', refreshOpenTrees)
  fitRepoActions()
})
onBeforeUnmount(() => {
  observer.disconnect()
  removeEventListener('git-panel:workspace-change', refreshOpenTrees)
  offDragEnd()
})

const moreFor = ref({ path: '', items: [] as { value: string; label: string; title: string }[] })
const moreConfig: DdConfig = {
  id: 'repo-more', minWidth: 150, reselect: true,
  items: () => moreFor.value.items,
  value: () => '',
  empty: () => '没有更多操作',
  onSelect: async item => {
    const path = moreFor.value.path
    force.path = path; force.key = item.value
    fitRepoActions()
    await nextTick()
    const acts = [...(list.value?.querySelectorAll<HTMLElement>('.repo-acts') || [])].find(a => a.dataset.path === path)
    acts?.querySelector<HTMLElement>(`button[data-key="${item.value}"]`)?.click()
  },
}
function openMore(r: Repo, e: MouseEvent) {
  const b = e.currentTarget as HTMLElement
  if (ddIsOpen('repo-more') && moreFor.value.path === r.path) { closeDropdown(); return }
  const acts = b.parentElement!
  moreFor.value = {
    path: r.path,
    items: [...acts.querySelectorAll<HTMLElement>('button[data-key][hidden]')]
      .map(h => ({ value: h.dataset.key!, label: h.dataset.label!, title: h.dataset.tooltip || '' })),
  }
  openDropdown({ ...moreConfig, key: r.path }, b)
}
</script>

<template>
  <section class="repo-panel" data-panel="repo" :data-collapsed="open ? undefined : ''">
    <div class="head repo-head">
      <slot name="grip" />
      <button class="ptoggle" :aria-expanded="open" @click.stop="toggle"><span class="caret" aria-hidden="true">▾</span>仓库</button>
      <span id="repo-count" class="count">{{ app.repos.length || '' }}</span>
      <span id="repo-batch" class="repo-batch push">
        <button v-for="a in REPO_ACTIONS.filter(x => x.batch)" :key="a.key" class="mini"
                :class="{ loading: app.batch.key === a.key }"
                :data-tooltip="`对${scopeLabel}（${app.repos.length} 个）执行「${a.label}」。` + a.title"
                :disabled="app.busy || !!app.batch.key || !app.repos.length" @click.stop="onBatch(a)">{{ batchLabel(a) }}</button>
      </span>
    </div>
    <div id="project-scope" role="status" :data-tooltip="app.scope?.scanRoots?.join('\n') || app.scope?.project || ''">{{ scopeText }}</div>
    <input id="filter" v-model="app.filter" type="search" aria-label="筛选仓库" placeholder="筛选仓库或分支" :disabled="app.busy">
    <div id="repo-list" ref="list" class="scroll">
      <div v-if="showInit" class="repo-init">
        <div>这个项目还不是 Git 仓库：<code>{{ app.scope!.project }}</code></div>
        <button class="primary" :disabled="app.busy"
                :data-tooltip="'在 ' + app.scope!.project + ' 里创建 master 分支的 Git 仓库，缺少时生成 .gitignore 和 README.md，可同时设置远端地址'"
                @click.stop="initRepo">初始化 Git 仓库</button>
      </div>
      <div v-for="r in shown" v-else :key="r.path" class="repo-row" :class="{ selected: app.repo === r.path }"
           @contextmenu.prevent.stop="openRepoMenu($event, r)">
        <button class="repo-line" :aria-pressed="app.repo === r.path" :aria-expanded="treeFor(r.path).open.has('')" :disabled="app.busy"
                :data-tooltip="r.path + (changesOf(r) ? '\n' + changesOf(r) + ' 个文件有未提交的改动' : '')" @click="toggleTree(r)">
          <span class="repo-tree-caret" aria-hidden="true">{{ treeFor(r.path).open.has('') ? '▾' : '▸' }}</span>
          <strong>{{ baseName(r.path) }}</strong><small>{{ r.branch || '未检出分支' }}</small>
          <em v-if="changesOf(r)" class="repo-dirty" :data-tooltip="changesOf(r) + ' 个文件有未提交的改动'">{{ changesOf(r) }}</em>
          <span>{{ r.upstream ? r.behind + '↓ ' + r.ahead + '↑' : '' }}</span>
        </button>
        <div v-if="planOf(r)" class="repo-plan" :data-tooltip="planText(r)">
          <span>{{ planText(r) }}</span>
          <em v-if="planOf(r)!.stashed" class="repo-stashed" data-tooltip="切换分支前自动储藏的改动，可在提交面板「弹出」里恢复">已自动储藏</em>
          <em v-if="offBranch(r)" :data-tooltip="planOf(r)!.error">{{ planOf(r)!.branches.length ? '目标 ' + planOf(r)!.branches.join(' / ') : '未填写分支' }}</em>
        </div>
        <div class="repo-acts" :data-path="r.path">
          <button v-for="a in REPO_ACTIONS.filter(x => x.batch)" :key="a.key" class="mini repo-act"
                  :class="{ loading: app.repoTasks.get(r.path) === a.key }"
                  :data-key="a.key" :data-label="a.label" :data-tooltip="a.title" :aria-label="a.label + ' ' + baseName(r.path)"
                  :disabled="app.repoTasks.has(r.path)" @click.stop="onRepoAction(r, a)">{{ a.label }}</button>
          <button v-for="mode in (['switch', 'pull'] as const)" :key="mode" class="mini repo-act repo-pick"
                  :class="{ loading: app.repoTasks.get(r.path) === mode }" :data-key="mode" :data-label="PICKERS[mode].label"
                  :data-tooltip="PICKERS[mode].title" :aria-label="PICKERS[mode].label + ' ' + baseName(r.path)" aria-haspopup="listbox"
                  :aria-expanded="pickerOpen(r.path, mode)" :disabled="app.repoTasks.has(r.path)"
                  @click.stop="openRepoPicker(r, mode, $event.currentTarget as HTMLElement)">{{ PICKERS[mode].label }}<span class="dd-caret"></span></button>
          <button v-for="a in REPO_ACTIONS.filter(x => !x.batch)" :key="a.key" class="mini repo-act"
                  :class="{ loading: app.repoTasks.get(r.path) === a.key }"
                  :data-key="a.key" :data-label="a.label" :data-tooltip="a.title" :aria-label="a.label + ' ' + baseName(r.path)"
                  :disabled="app.repoTasks.has(r.path)" @click.stop="onRepoAction(r, a)">{{ a.label }}</button>
          <button class="mini repo-act" data-key="terminal" data-label="终端" data-tooltip="在该仓库中打开终端" @click.stop="openTerminal(r.path)">终端</button>
          <button class="mini repo-act repo-more" data-more="1" data-tooltip="更多操作" :aria-label="'更多操作 ' + baseName(r.path)"
                  aria-haspopup="listbox" :aria-expanded="ddIsOpen('repo-more', r.path)" hidden @click.stop="openMore(r, $event)">⋯</button>
        </div>
        <div v-if="treeFor(r.path).open.has('')" class="repo-tree" role="tree" :aria-label="baseName(r.path) + ' 文件'">
          <div v-if="treeFor(r.path).error.get('')" class="tree-message">{{ treeFor(r.path).error.get('') }}</div>
          <div v-else-if="treeFor(r.path).loading.has('')" class="tree-message">正在读取目录…</div>
          <RepoTree v-else :repo="r.path" parent="" :depth="0" :entries="childEntries(r.path, '')"
                    :open="treeFor(r.path).open" :loading="treeFor(r.path).loading" :errors="treeFor(r.path).error"
                    :children="childEntries" :active-key="app.activeKey" @toggle="toggleDir" @file="viewFile"
                    @menu="openTreeMenu" />
        </div>
      </div>
    </div>
  </section>
</template>
