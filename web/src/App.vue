<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ApiSettings from './components/ApiSettings.vue'
import AskDialog from './components/AskDialog.vue'
import BlameCard from './components/BlameCard.vue'
import DropdownPopover from './components/DropdownPopover.vue'
import HoverTip from './components/HoverTip.vue'
import { refreshRepos } from './actions'
import { startBackground } from './hot'
import { app, call, run } from './store'
import ProjectImport from './components/ProjectImport.vue'
import ScanDirectoryPicker from './components/ScanDirectoryPicker.vue'
import { prefs, sessionPrefs } from './lib/storage'
import WorkbenchLayout from './components/WorkbenchLayout.vue'

const fileMode = location.protocol === 'file:' || location.protocol === 'data:'

/* ---------- header: which project to follow ---------- */
const followLabel = () => (app.followSource === 'auto' && app.scope?.source ? '自动识别 · ' + app.scope.source : '自动识别')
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
const setScope = run(async (mode: typeof app.scopeMode) => {
  const previous = app.scopeMode
  app.scopeMode = mode
  app.scopeLoading = true
  try { await refreshRepos() }
  catch (e) { app.scopeMode = previous; throw e }
  finally { app.scopeLoading = false }
})
function onScope(event: Event) {
  const select = event.target as HTMLSelectElement
  const mode = select.value as typeof app.scopeMode
  if (mode === 'project' && !app.plan) {
    select.value = app.scopeMode   // stays until an import succeeds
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

onMounted(() => {
  if (fileMode) return
  call('codex_projects').then(list => { app.codexProjects = list }).catch(() => {}).finally(startBackground)
})
</script>

<template>
  <header>
    <h1>Git 工作台</h1><span class="spacer"></span>
    <select id="follow-source" v-model="app.followSource" aria-label="项目来源" class="mini" :disabled="app.busy" @change="onFollowSource">
      <option value="auto">{{ followLabel() }}</option><option value="claude">Claude</option><option value="codex">Codex</option><option value="dsh">DeepSeek Harness</option>
    </select>
    <select v-show="app.followSource === 'codex' && app.scope?.source === 'Codex'" id="codex-project" v-model="app.codexProject"
            aria-label="Codex 项目跟随方式" class="mini" :disabled="app.busy" @change="onCodexProject">
      <option value="">跟随当前聊天</option>
      <option v-for="p in app.codexProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
    <select id="scope-mode" class="mini" aria-label="仓库范围" :value="app.scopeMode" :aria-busy="app.scopeLoading || undefined"
            :disabled="app.busy" @change="onScope">
      <option value="follow">跟随项目</option><option value="all">查看全部仓库</option><option value="project">项目</option>
    </select>
    <span v-if="app.scopeLoading" class="scope-loading" role="status">加载中…</span>
    <button v-if="app.scopeMode === 'project'" class="mini" :disabled="app.busy" @click="projectImport?.show()">导入项目</button>
    <button v-if="app.scopeMode !== 'follow'" class="mini" :disabled="app.busy" @click="configureScan">设置扫描范围</button>
    <span id="layout-mode-control"></span>
    <ApiSettings />
    <button id="refresh" class="mini" :disabled="app.busy" @click="refresh">刷新</button>
  </header>
  <div v-if="fileMode" class="file-warning">
    这是直接打开的本地文件，读不到仓库数据。请改为打开 <a href="http://127.0.0.1:4368/">http://127.0.0.1:4368/</a>。
  </div>
  <WorkbenchLayout />
  <HoverTip />
  <BlameCard />
  <AskDialog />
  <ProjectImport ref="projectImport" @scan="configureScan" />
  <ScanDirectoryPicker ref="scanPicker" @save="saveScan" />
  <DropdownPopover />
</template>
