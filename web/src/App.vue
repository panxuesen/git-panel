<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ApiSettings from './components/ApiSettings.vue'
import UiSelect from './components/UiSelect.vue'
import UiTooltip from './components/UiTooltip.vue'
import AskDialog from './components/AskDialog.vue'
import BlameCard from './components/BlameCard.vue'
import ContextMenu from './components/ContextMenu.vue'
import DropdownPopover from './components/DropdownPopover.vue'
import HoverTip from './components/HoverTip.vue'
import { openRecentProject, refreshRepos, removePlan, removeRecentProject, switchPlan, updatePlan } from './actions'
import { startBackground } from './hot'
import { app, call, run } from './store'
import ProjectImport from './components/ProjectImport.vue'
import PlanEdit from './components/PlanEdit.vue'
import ScanDirectoryPicker from './components/ScanDirectoryPicker.vue'
import { closeDropdown, ddIsOpen, toggleDropdown, type DdButton, type DdConfig } from './ui/dropdown'
import { baseName, shortDate } from './lib/format'
import type { ProjectPlan, SavedPlan } from './lib/types'
import { prefs, sessionPrefs } from './lib/storage'
import WorkbenchLayout from './components/WorkbenchLayout.vue'

const fileMode = location.protocol === 'file:' || location.protocol === 'data:'

/* ---------- header: which project to follow ---------- */
const followLabel = () => (app.followSource === 'auto' && app.scope?.source && app.scopeMode !== 'recent' ? '自动识别 · ' + app.scope.source : '自动识别')
const onFollowSource = run(async () => {
  sessionPrefs.setItem('git-panel-follow-source', app.followSource)
  app.scopeMode = 'follow'
  await refreshRepos()
})
const onCodexProject = run(async () => {
  sessionPrefs.setItem('git-panel-codex-project-override', app.codexProject)
  app.scopeMode = 'follow'
  await refreshRepos()
})
const projectImport = ref<InstanceType<typeof ProjectImport>>()
const planEdit = ref<InstanceType<typeof PlanEdit>>()
const setScope = run(async (mode: typeof app.scopeMode) => {
  const previous = app.scopeMode
  app.scopeMode = mode
  app.scopeLoading = true
  try { await refreshRepos() }
  catch (e) { app.scopeMode = previous; throw e }
  finally { app.scopeLoading = false }
})
function onScope(value: string) {
  const mode = value as typeof app.scopeMode
  if (mode === 'project' && !app.plan) {
    projectImport.value?.show()
  } else void setScope(mode)
}
const refresh = run(async () => {
  app.scopeLoading = app.scopeMode !== 'follow'
  try { await refreshRepos(undefined, true) }
  finally { app.scopeLoading = false }
})
const scanPicker = ref<InstanceType<typeof ScanDirectoryPicker>>()
const configureScan = () => scanPicker.value?.show()
const saveScan = run(async (roots: string[]) => {
  const previous = app.scanRoots
  app.scanRoots = roots
  app.scopeLoading = true
  try {
    await refreshRepos(undefined, true)
    prefs.setItem('gp-scan-roots', JSON.stringify(app.scanRoots))
  } catch (e) {
    app.scanRoots = previous
    throw e
  } finally { app.scopeLoading = false }
})

/* ---------- 需求列表: imported requirements in the top-bar dropdown ---------- */
const KIND_LABEL: Record<string, string> = { all: '所有', frontend: '前端', backend: '后端' }
function planBranches(p: ProjectPlan) {
  const kinds = p.kind === 'all' ? '' : p.kind
  return [...new Set(p.groups.filter(g => g.services.some(s => !kinds || s.kind === kinds)).map(g => g.branch).filter(Boolean))]
}
const planMeta = (p: SavedPlan) => [KIND_LABEL[p.kind] || '所有', p.matched != null ? p.matched + ' 个仓库' : '',
  planBranches(p).join(' / ')].filter(Boolean).join(' · ')
const activePlan = (p: SavedPlan) => app.scopeMode === 'project' && app.plan?.input === p.input
function planTitle(p: SavedPlan) {
  const branches = planBranches(p)
  const source = p.input.length > 160 ? p.input.slice(0, 160) + '…' : p.input
  return [p.title || '未命名需求', source, branches.length ? '目标分支：' + branches.join(' / ') : '',
    activePlan(p) ? '当前需求（点击重试切换分支）' : '点击切换到该需求并把仓库切到对应分支'].filter(Boolean).join('\n')
}
const findPlan = (value: string) => app.plans.find(p => p.input === value)
const planDd: DdConfig = {
  id: 'plan-pick', title: '需求列表', searchable: true, searchPlaceholder: '搜索需求', minWidth: 340, maxHeight: 420,
  reselect: true,
  value: () => (app.scopeMode === 'project' && app.plan ? app.plan.input : ''),
  empty: () => '还没有导入需求',
  items: () => app.plans.map(p => ({ value: p.input, label: p.title || '未命名需求', sub: planMeta(p), title: planTitle(p) })),
  onSelect: item => { const plan = findPlan(item.value); if (plan) switchPlan(plan) },
  rowActions: item => {
    const plan = findPlan(item.value)
    if (!plan) return []
    const actions: DdButton[] = []
    if (/^https?:\/\//i.test(plan.input)) {
      actions.push({ label: '更新', disabled: app.busy, title: '通过原链接重新获取最新的项目和 release 分支（需求中途可能新增服务），并切换新增或变更的仓库',
        onClick: () => { closeDropdown(); updatePlan(plan) } })
    }
    actions.push({ label: '编辑', disabled: app.busy, title: '手动编辑需求的 wiki 链接或发布文案，保存后按最新文案更新并切换分支',
      onClick: () => { closeDropdown(); planEdit.value?.show(plan) } })
    actions.push({ label: '移除', cls: 'g-reset', disabled: app.busy, title: '从需求列表移除（不会改动仓库）',
      onClick: () => removePlan(plan) })
    return actions
  },
}
const planLabel = computed(() => {
  const active = app.scopeMode === 'project' && app.plan ? app.plan.title || '未命名需求' : ''
  return active ? '需求：' + active : '需求（' + app.plans.length + '）'
})

/* ---------- 最近打开: projects that appeared while following the agent ---------- */
const recentDd: DdConfig = {
  id: 'recent-pick', title: '最近打开', searchable: true, searchPlaceholder: '搜索最近打开的项目', minWidth: 360, maxHeight: 420,
  reselect: true,
  value: () => (app.scopeMode === 'recent' ? app.recentProject : ''),
  empty: () => '还没有最近打开的项目',
  items: () => app.recentProjects.map(p => ({
    value: p.path,
    label: p.name || baseName(p.path),
    sub: p.path,
    search: [p.name, p.path, p.source].filter(Boolean).join(' '),
    title: [p.name || baseName(p.path), p.path, p.source ? '来源：' + p.source : '',
      p.at ? '最近打开：' + shortDate(new Date(p.at).toISOString()) : ''].filter(Boolean).join('\n'),
  })),
  onSelect: item => openRecentProject(item.value),
  rowActions: item => [{ label: '移除', cls: 'g-reset', disabled: app.busy, title: '从最近打开中移除',
    onClick: () => removeRecentProject(item.value) }],
}
const recentLabel = computed(() => {
  const active = app.scopeMode === 'recent' ? app.recentProjects.find(p => p.path === app.recentProject) : null
  return active ? '最近打开：' + (active.name || baseName(active.path)) : '最近打开（' + app.recentProjects.length + '）'
})

onMounted(() => {
  if (fileMode) return
  void startBackground()
  call('codex_projects').then(list => { app.codexProjects = list }).catch(() => {})
})
</script>

<template>
  <header>
    <h1><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="6" r="1.5"/><path d="M4 5v6M4 9c0-2 2-3 4-3h2.5"/></svg></span>Git 工作台</h1><span class="spacer"></span>
    <UiSelect id="follow-source" v-model="app.followSource" aria-label="项目来源" class="mini" :disabled="app.busy"
              :options="[{ value: 'auto', label: followLabel() }, { value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' },
                         { value: 'dsh', label: 'DeepSeek Harness' }, { value: 'workbuddy', label: 'WorkBuddy' }]" @change="onFollowSource" />
    <UiSelect v-if="app.followSource === 'codex' && app.scope?.source === 'Codex'" id="codex-project" v-model="app.codexProject"
              aria-label="Codex 项目跟随方式" class="mini" :disabled="app.busy" searchable :min-width="240"
              :options="[{ value: '', label: '跟随当前聊天' }, ...app.codexProjects.map(p => ({ value: p.id, label: p.name }))]" @change="onCodexProject" />
    <UiSelect id="scope-mode" class="mini" aria-label="仓库范围" :model-value="app.scopeMode" :aria-busy="app.scopeLoading || undefined"
              :disabled="app.busy" :options="[...(app.scopeMode === 'recent' ? [{ value: 'recent', label: '最近打开' }] : []),
                         { value: 'follow', label: '跟随 agent' }, { value: 'project', label: '跟随项目' }, { value: 'all', label: '自定义扫描范围' }]" @change="onScope" />
    <span v-if="app.scopeLoading" class="scope-loading" role="status">加载中…</span>
    <button id="recent-picker" class="mini repo-pick" :disabled="app.busy"
            aria-haspopup="listbox" :aria-expanded="ddIsOpen('recent-pick')"
            data-tooltip="最近打开：查看跟随 agent 时出现过的项目，点击可切换查看"
            @click="toggleDropdown(recentDd, $event.currentTarget as HTMLElement)">
      <span class="plan-pick-label">{{ recentLabel }}</span><span class="dd-caret"></span>
    </button>
    <button v-if="app.plans.length" id="plan-picker" class="mini repo-pick" :disabled="app.busy"
            aria-haspopup="listbox" :aria-expanded="ddIsOpen('plan-pick')"
            data-tooltip="需求列表：点击切换需求，并把对应仓库切到该需求的 release 分支"
            @click="toggleDropdown(planDd, $event.currentTarget as HTMLElement)">
      <span class="plan-pick-label">{{ planLabel }}</span><span class="dd-caret"></span>
    </button>
    <button v-if="app.scopeMode === 'project'" class="mini" :disabled="app.busy" @click="projectImport?.show()">导入项目</button>
    <button v-if="app.scopeMode === 'project' || app.scopeMode === 'all'" class="mini" :disabled="app.busy" @click="configureScan">设置扫描范围</button>
    <span class="hdr-sep" aria-hidden="true"></span>
    <span id="layout-mode-control"></span>
    <ApiSettings />
    <button id="refresh" class="mini" :disabled="app.busy" @click="refresh">刷新</button>
  </header>
  <div v-if="fileMode" class="file-warning">
    这是直接打开的本地文件，读不到仓库数据。请改为打开 <a href="http://127.0.0.1:4368/">http://127.0.0.1:4368/</a>。
  </div>
  <WorkbenchLayout />
  <HoverTip />
  <UiTooltip />
  <BlameCard />
  <AskDialog />
  <ProjectImport ref="projectImport" @scan="configureScan" />
  <PlanEdit ref="planEdit" />
  <ScanDirectoryPicker ref="scanPicker" @save="saveScan" />
  <DropdownPopover />
  <ContextMenu />
</template>
