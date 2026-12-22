<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { setDiffMode } from '../actions'
import { relative } from '../lib/format'
import { hideBlame, scheduleBlameHide, scheduleBlameShow } from '../ui/blameCard'
import { colDrag, onColDragEnd } from '../ui/colDrag'
import { parsePatch } from '../lib/patch'
import { painter } from '../lib/syntax'
import { splitTable, unifiedTable } from '../lib/diffTable'
import { app, call, graphBranch } from '../store'
import { usePanel } from '../ui/panel'
import ConflictEditor from './ConflictEditor.vue'

const { open, toggle } = usePanel('diff')
const view = ref<HTMLElement>()
const map = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const thumb = ref<HTMLElement>()

const d = computed(() => app.diff)
const KIND: Record<string, string> = { UU: '双方都修改了', AA: '双方都新增了', DU: '当前分支删除了，传入分支修改了', UD: '当前分支修改了，传入分支删除了',
  AU: '当前分支新增，传入分支有冲突', UA: '传入分支新增，当前分支有冲突', DD: '双方都删除了' }
const sub = computed(() => {
  const x = d.value
  if (!x) return ''
  const v = x.conflict
  if (!v) return x.sub ? '  ' + x.sub : ''
  const lineConflict = v.exists && !v.binary && (v.code === 'UU' || v.code === 'AA' || v.blocks)
  return '  冲突 · ' + (KIND[v.code] || v.code) + (lineConflict ? (v.blocks ? ` · 还有 ${v.blocks} 处` : ' · 已全部选择') : '')
})

// What the body shows: a placeholder message, the conflict editor, or the diff table.
const body = computed(() => {
  const x = d.value
  if (!x) return { kind: 'empty' as const, text: '点击左侧的文件查看差异。' }
  if (x.conflict) return { kind: 'conflict' as const }
  if (x.tooLarge) return { kind: 'empty' as const, text: x.fileView ? '文件超过 2 MB，不显示内容。' : '文件过大，不显示内容。' }
  if (x.binary) return { kind: 'empty' as const, text: x.fileView ? '二进制文件，无法显示文本内容。' : '二进制文件，无法显示文本差异。' }
  if (x.fileView) {
    const lines = (x.content || '').split('\n')
    const P = painter(x.title, lines.length)
    const state = P.start(lines)
    const html = lines.map((line, i) => `<tr><td class="n">${i + 1}</td><td class="code">${P.line(line, state)}</td></tr>`).join('')
    return { kind: 'file' as const, html }
  }
  const hunks = parsePatch(x.patch || '')
  if (!hunks.length) {
    const meta = (x.patch || '').split('\n').filter(l => /^(old mode|new mode|similarity|rename|copy)/.test(l)).join('\n')
    return { kind: 'empty' as const, text: meta ? '只有元数据变更：\n' + meta : '没有可显示的文本差异。' }
  }
  const P = painter(x.title, hunks.reduce((a, h) => a + h.lines.length, 0))
  const split = app.diffMode === 'split'
  return { kind: 'table' as const, split, html: split ? splitTable(hunks, P) : unifiedTable(hunks, P), partial: !!x.partial }
})
const hasTable = computed(() => body.value.kind === 'table' || body.value.kind === 'conflict')

/* ---------- line blame (click a line in the diff, like GitLens) ----------
   Clicking a code line asks the server who last changed it (git blame on the version shown on
   that side) and writes "作者，时间 · 分支 · 描述" at the end of the line; hovering it shows the
   full message. Clicking the line again, or Esc, hides it. The table is v-html, so the blame
   tag is added to the DOM directly and goes away whenever the table is re-rendered. */
const blameCache = new Map<string, any>()
let blameToken = 0
function blameText(b: any) {
  if (b.uncommitted) return b.staged ? '已暂存，尚未提交' : '尚未提交的改动'
  return [b.author + '，' + relative(b.ts), b.branch, b.summary].filter(Boolean).join(' · ')
}
function clearBlame() {
  blameToken++
  hideBlame()
  view.value?.querySelectorAll('.blame').forEach(x => x.remove())
  view.value?.querySelectorAll('tr.blame-on').forEach(x => x.classList.remove('blame-on'))
}
async function onClick(e: MouseEvent) {
  const ctx = d.value?.blame
  const target0 = e.target as HTMLElement
  const tr = target0.closest('table.diff:not(.cf-table) tr') as HTMLTableRowElement | null
  if (!ctx || !tr || tr.classList.contains('hunk') || target0.closest('.blame')) return
  if (getSelection()?.toString()) return  // selecting text, not asking for blame
  const split = tr.closest('table')!.classList.contains('split')
  const cell = target0.closest('td')
  const side = split ? ([...tr.cells].indexOf(cell as HTMLTableCellElement) < 2 ? 'old' : 'new') : tr.dataset.new ? 'new' : 'old'
  const line = +(tr.dataset[side] || 0)
  if (!line) return
  const target = split ? tr.cells[side === 'old' ? 1 : 3] : tr.cells[2]
  const again = tr.classList.contains('blame-on') && target.querySelector('.blame')
  clearBlame()
  if (again) return
  const token = blameToken
  tr.classList.add('blame-on')
  const tag = document.createElement('span')
  tag.className = 'blame loading'
  tag.textContent = '正在读取提交信息…'
  target.append(tag)
  const key = JSON.stringify([ctx, side, line, ctx.source === 'commit' ? '' : app.state?.workspaceVersion])
  try {
    let b = blameCache.get(key)
    if (!b) {
      b = await call('blame', { ...ctx, side, line })
      // Uncommitted lines change as you edit, so only cache committed answers.
      if (!b.uncommitted) blameCache.set(key, b)
    }
    if (token !== blameToken || !tag.isConnected) return
    if (!b.uncommitted) b = { ...b, branch: graphBranch.map.get(b.hash) || b.branch }
    tag.classList.remove('loading')
    tag.classList.toggle('pending', !!b.uncommitted)
    tag.textContent = blameText(b)
    // The details open in BlameCard (fast, styled) instead of a native title tooltip.
    tag.setAttribute('aria-label', blameText(b))
    tag.onmouseenter = () => scheduleBlameShow(tag, b)
    tag.onmouseleave = scheduleBlameHide
  } catch (err) {
    if (token !== blameToken || !tag.isConnected) return
    tag.classList.remove('loading')
    tag.textContent = (err as Error).message
  }
}
const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && view.value?.querySelector('.blame')) clearBlame() }

/* ---------- overview ruler (缩略滚动) ----------
   Markers for every added/removed row across the whole diff, plus a thumb for the visible area.
   In split view deletions sit on the left half and additions on the right half, like VS Code. */
const MAP_COLORS: Record<string, string> = { del: '#c9545a', add: '#4caf62', hunk: '#4a6f9a', ours: '#4caf62', theirs: '#4a8fd9' }
let marks: { top: number; height: number; kind: string; side: string }[] = []
function collectMarks() {
  const v = view.value!, table = v.querySelector('table.diff') as HTMLTableElement | null
  if (!table) return []
  const base = v.getBoundingClientRect().top - v.scrollTop
  const split = table.classList.contains('split')
  const out: typeof marks = []
  for (const tr of table.rows) {
    const c = tr.classList
    const kinds: [string, string][] = c.contains('hunk') || c.contains('cf-head') ? [['hunk', 'all']]
      : c.contains('cf-ours') ? [['ours', 'all']] : c.contains('cf-theirs') ? [['theirs', 'all']]
      : split ? ([tr.cells[1]?.classList.contains('del') && ['del', 'left'], tr.cells[3]?.classList.contains('add') && ['add', 'right']].filter(Boolean) as [string, string][])
      : tr.cells[2]?.classList.contains('del') ? [['del', 'all']] : tr.cells[2]?.classList.contains('add') ? [['add', 'all']] : []
    if (!kinds.length) continue
    const r = tr.getBoundingClientRect()
    for (const [kind, side] of kinds) {
      const last = out.at(-1)
      // Merge touching rows of the same kind so a long block is one rectangle.
      if (last && last.kind === kind && last.side === side && Math.abs(last.top + last.height - (r.top - base)) < 1) last.height += r.height
      else out.push({ top: r.top - base, height: r.height, kind, side })
    }
  }
  return out
}
function placeThumb() {
  const v = view.value, t = thumb.value, m = map.value
  if (!v || !t || !m) return
  const h = m.clientHeight, total = v.scrollHeight
  if (total <= v.clientHeight + 1) { t.hidden = true; return }
  t.hidden = false
  const size = Math.max(v.clientHeight / total * h, 16)
  t.style.top = v.scrollTop / (total - v.clientHeight) * (h - size) + 'px'
  t.style.height = size + 'px'
}
function paintMap() {
  const v = view.value, m = map.value, cv = canvas.value
  if (!v || !m || !cv || !hasTable.value) return
  const w = m.clientWidth, h = m.clientHeight, dpr = window.devicePixelRatio || 1
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
  const ctx = cv.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const scale = h / Math.max(v.scrollHeight, 1)
  for (const mk of marks) {
    const x = mk.side === 'right' ? w / 2 : 0, width = mk.side === 'all' ? w : w / 2
    ctx.fillStyle = MAP_COLORS[mk.kind]
    if (mk.kind === 'hunk') ctx.fillRect(0, Math.floor(mk.top * scale), w, 1)
    else ctx.fillRect(x, mk.top * scale, width, Math.max(mk.height * scale, 2))
  }
  placeThumb()
}
function drawMap() { if (!open.value) return; marks = hasTable.value ? collectMarks() : []; paintMap() }
let frame = 0
function redrawSoon() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawMap() }) }

// Click jumps there (the visible area is centred on the point); dragging scrolls continuously.
function onMapDown(e: PointerEvent) {
  if (e.button !== 0) return
  const m = map.value!, v = view.value!, t = thumb.value!
  const rect = m.getBoundingClientRect(), tr = t.getBoundingClientRect()
  const onThumb = !t.hidden && e.clientY >= tr.top && e.clientY <= tr.bottom
  const grab = onThumb ? e.clientY - tr.top : tr.height / 2
  const scrollTo = (y: number) => {
    const range = rect.height - tr.height
    const ratio = range > 0 ? Math.min(Math.max((y - rect.top - grab) / range, 0), 1) : 0
    v.scrollTop = ratio * (v.scrollHeight - v.clientHeight)
  }
  e.preventDefault()
  m.setPointerCapture(e.pointerId)
  m.classList.add('dragging')
  if (!onThumb) scrollTo(e.clientY)
  const move = (ev: PointerEvent) => scrollTo(ev.clientY)
  const up = () => { m.classList.remove('dragging'); m.removeEventListener('pointermove', move); m.removeEventListener('pointerup', up); m.removeEventListener('pointercancel', up) }
  m.addEventListener('pointermove', move)
  m.addEventListener('pointerup', up)
  m.addEventListener('pointercancel', up)
}
// Wheel over the ruler scrolls the diff.
function onMapWheel(e: WheelEvent) { view.value!.scrollTop += e.deltaY; e.preventDefault() }

// A new diff (or view mode) starts at the top; the conflict editor keeps its place while
// choices are made in it.
watch(body, async (now, before) => {
  blameToken++
  hideBlame()
  await nextTick()
  if (now.kind !== 'conflict' || before?.kind !== 'conflict') view.value && (view.value.scrollTop = 0)
  drawMap()
})
// Line wrapping changes row heights when the panel width changes, so re-measure on resize.
// Measuring touches every row, so during a column drag it waits until the drag ends.
const ro = new ResizeObserver(() => { if (colDrag.active) placeThumb(); else redrawSoon() })
watch(open, expanded => { if (expanded) nextTick(redrawSoon); else hideBlame() })
const offDragEnd = onColDragEnd(redrawSoon)
onBeforeUnmount(offDragEnd)
onMounted(() => {
  if (view.value) ro.observe(view.value)
  document.addEventListener('keydown', onEsc)
  map.value?.addEventListener('wheel', onMapWheel, { passive: false })
})
onBeforeUnmount(() => { ro.disconnect(); document.removeEventListener('keydown', onEsc) })
defineExpose({ redrawSoon })
</script>

<template>
  <section id="diff-panel" class="diff-panel" data-panel="diff" :data-collapsed="open ? undefined : ''">
    <div class="head">
      <slot name="grip" />
      <button class="ptoggle diff-toggle" :aria-expanded="open" :title="open ? '收起差异' : '展开差异'" @click.stop="toggle">
        <span class="caret" aria-hidden="true">▾</span>
        <span id="diff-title" :title="d?.title">{{ d?.title || '差异' }}</span>
      </button>
      <span id="diff-sub" :title="sub">{{ sub }}</span>
      <div v-if="!d?.fileView" class="seg push" role="group" aria-label="差异视图">
        <button id="mode-split" :aria-pressed="app.diffMode === 'split'" @click="setDiffMode('split')">并排</button>
        <button id="mode-unified" :aria-pressed="app.diffMode === 'unified'" @click="setDiffMode('unified')">合并</button>
      </div>
    </div>
    <div id="diff-box" :class="{ 'has-map': hasTable }">
      <div id="diff-view" ref="view" class="scroll" @click="onClick" @scroll.passive="placeThumb(); hideBlame()">
        <div v-if="body.kind === 'empty'" class="placeholder">{{ body.text }}</div>
        <ConflictEditor v-else-if="body.kind === 'conflict'" :v="d!.conflict!" />
        <table v-else-if="body.kind === 'file'" class="diff file-content" v-html="body.html"></table>
        <template v-else>
          <div v-if="body.partial" class="diff-note">差异过大，只显示部分内容（上下文已缩减）。</div>
          <table class="diff" :class="{ split: body.split }" v-html="body.html"></table>
        </template>
      </div>
      <div id="diff-map" ref="map" v-show="hasTable" aria-hidden="true" @pointerdown="onMapDown">
        <canvas ref="canvas"></canvas><div ref="thumb" class="thumb"></div>
      </div>
    </div>
  </section>
</template>
