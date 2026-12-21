<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import ApiSettings from './components/ApiSettings.vue'
import AskDialog from './components/AskDialog.vue'
import BlameCard from './components/BlameCard.vue'
import ChangesPanel from './components/ChangesPanel.vue'
import CommitPanel from './components/CommitPanel.vue'
import DiffPanel from './components/DiffPanel.vue'
import DropdownPopover from './components/DropdownPopover.vue'
import GraphPanel from './components/GraphPanel.vue'
import HoverTip from './components/HoverTip.vue'
import RepoPanel from './components/RepoPanel.vue'
import { refreshRepos } from './actions'
import { startBackground } from './hot'
import { app, call, run } from './store'
import ScanDirectoryPicker from './components/ScanDirectoryPicker.vue'
import { prefs, sessionPrefs } from './lib/storage'
import { endColDrag, startColDrag } from './ui/colDrag'

const fileMode = location.protocol === 'file:' || location.protocol === 'data:'

/* ---------- header: which project to follow ---------- */
const followLabel = () => (app.followSource === 'auto' && app.scope?.source ? '自动识别 · ' + app.scope.source : '自动识别')
const onFollowSource = run(async () => {
  sessionPrefs.setItem('git-panel-follow-source', app.followSource)
  app.allRepos = false
  await refreshRepos()
})
const onCodexProject = run(async () => {
  sessionPrefs.setItem('git-panel-codex-project-override', app.codexProject)
  app.allRepos = false
  await refreshRepos()
})
// Listing every desktop repository takes a few seconds, so the button shows a spinner meanwhile.
const toggleScope = run(async () => {
  app.allRepos = !app.allRepos
  app.scopeLoading = true
  try { await refreshRepos() }
  catch (e) { app.allRepos = !app.allRepos; throw e }
  finally { app.scopeLoading = false }
})
const refresh = run(async () => {
  app.scopeLoading = app.allRepos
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

/* ---------- layout ----------
   Two-column width (between the narrow and the very wide layouts): the commit box sits under
   the repository list so each column holds two panels. Elsewhere it heads the main column. */
const notTwoColumn = matchMedia('(max-width:820px), (min-width:1680px)')
const twoColumn = ref(!notTwoColumn.matches)
const onMedia = () => { twoColumn.value = !notTwoColumn.matches }

// Very wide layout: drag a column's right edge to resize it. Widths are remembered;
// double-click (or Enter) on the handle restores the default. Arrow keys nudge by 20px.
/* While dragging, the width goes straight onto the layout's CSS variable once per animation
   frame: no Vue re-render, and every size it needs was read once when the drag began, so a
   move never forces a layout. The diff table is frozen at its starting width meanwhile, so the
   (possibly thousands of) diff lines do not re-wrap on every frame; they re-flow once on release. */
const layout = ref<HTMLElement>()
const MIN: Record<string, number> = { '--repo-w': 220, '--main-w': 360 }
const DIFF_MIN = 420
const widths: Record<string, number> = JSON.parse(prefs.getItem('gp-col-widths') || '{}')
const store = () => prefs.setItem('gp-col-widths', JSON.stringify(widths))
function applyWidth(name: string) {
  const el = layout.value
  if (!el) return
  if (widths[name]) el.style.setProperty(name, widths[name] + 'px'); else el.style.removeProperty(name)
}
function maxWidth(name: string) {
  const other = name === '--repo-w' ? '--main-w' : '--repo-w'
  const otherW = layout.value!.querySelector(`[data-var="${other}"]`)!.parentElement!.getBoundingClientRect().width
  return layout.value!.getBoundingClientRect().width - otherW - DIFF_MIN - 16
}
const clampTo = (name: string, w: number, max: number) => Math.round(Math.max(MIN[name], Math.min(w, max)))
function freezeDiff() {
  const table = document.querySelector<HTMLElement>('#diff-view table.diff')
  if (!table) return () => {}
  table.style.width = table.getBoundingClientRect().width + 'px'
  return () => { table.style.width = '' }
}
function startResize(e: PointerEvent, name: string) {
  if (e.button !== 0) return
  e.preventDefault()
  const handle = e.currentTarget as HTMLElement, col = handle.parentElement!
  const startX = e.clientX, startW = col.getBoundingClientRect().width
  const max = maxWidth(name)
  const unfreeze = freezeDiff()
  handle.setPointerCapture(e.pointerId)
  handle.classList.add('dragging'); document.body.classList.add('col-resizing')
  startColDrag()
  let x = startX, frame = 0
  const paint = () => { frame = 0; widths[name] = clampTo(name, startW + x - startX, max); applyWidth(name) }
  const move = (ev: PointerEvent) => { x = ev.clientX; if (!frame) frame = requestAnimationFrame(paint) }
  const up = () => {
    if (frame) { cancelAnimationFrame(frame); paint() }
    handle.classList.remove('dragging'); document.body.classList.remove('col-resizing')
    handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up)
    unfreeze()
    store()
    endColDrag()
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', up)
}
function resetWidth(name: string) { delete widths[name]; applyWidth(name); store(); endColDrag() }
function nudge(e: KeyboardEvent, name: string) {
  if (e.key === 'Enter') { resetWidth(name); return }
  const step = e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0
  if (!step) return
  e.preventDefault()
  const col = (e.currentTarget as HTMLElement).parentElement!
  widths[name] = clampTo(name, col.getBoundingClientRect().width + step, maxWidth(name))
  applyWidth(name)
  store()
  endColDrag()
}

onMounted(() => {
  Object.keys(MIN).forEach(applyWidth)
  notTwoColumn.addEventListener('change', onMedia)
  if (fileMode) return
  call('codex_projects').then(list => { app.codexProjects = list }).catch(() => {}).finally(startBackground)
})
onBeforeUnmount(() => notTwoColumn.removeEventListener('change', onMedia))
</script>

<template>
  <header>
    <h1>Git 工作台</h1><span class="spacer"></span>
    <select id="follow-source" v-model="app.followSource" aria-label="项目来源" class="mini" :disabled="app.busy" @change="onFollowSource">
      <option value="auto">{{ followLabel() }}</option><option value="claude">Claude</option><option value="codex">Codex</option>
    </select>
    <select v-show="app.followSource === 'codex' && app.scope?.source === 'Codex'" id="codex-project" v-model="app.codexProject"
            aria-label="Codex 项目跟随方式" class="mini" :disabled="app.busy" @change="onCodexProject">
      <option value="">跟随当前聊天</option>
      <option v-for="p in app.codexProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
    <button id="scope-toggle" class="mini" :class="{ loading: app.scopeLoading }" :aria-busy="app.scopeLoading || undefined"
            :disabled="app.busy" @click="toggleScope">{{ app.scopeLoading ? '加载中…' : app.allRepos ? '跟随项目' : '查看全部仓库' }}</button>
    <button v-if="app.allRepos" class="mini" :disabled="app.busy" @click="configureScan">设置扫描范围</button>
    <ApiSettings />
    <button id="refresh" class="mini" :disabled="app.busy" @click="refresh">刷新</button>
  </header>
  <div v-if="fileMode" class="file-warning">
    这是直接打开的本地文件，读不到仓库数据。请改为打开 <a href="http://127.0.0.1:4368/">http://127.0.0.1:4368/</a>。
  </div>
  <div ref="layout" class="layout">
    <div class="col repo-col">
      <RepoPanel />
      <CommitPanel v-if="twoColumn" />
      <div class="col-resizer" data-var="--repo-w" role="separator" aria-orientation="vertical" aria-label="调整仓库列宽度"
           tabindex="0" title="拖动调整宽度，双击恢复默认"
           @pointerdown="startResize($event, '--repo-w')" @dblclick="resetWidth('--repo-w')" @keydown="nudge($event, '--repo-w')"></div>
    </div>
    <div class="col main-col">
      <CommitPanel v-if="!twoColumn" />
      <ChangesPanel />
      <GraphPanel />
      <div class="col-resizer" data-var="--main-w" role="separator" aria-orientation="vertical" aria-label="调整中间列宽度"
           tabindex="0" title="拖动调整宽度，双击恢复默认"
           @pointerdown="startResize($event, '--main-w')" @dblclick="resetWidth('--main-w')" @keydown="nudge($event, '--main-w')"></div>
    </div>
    <DiffPanel />
  </div>
  <HoverTip />
  <BlameCard />
  <AskDialog />
  <ScanDirectoryPicker ref="scanPicker" @save="saveScan" />
  <DropdownPopover />
</template>
