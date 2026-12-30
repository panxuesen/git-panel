<script setup lang="ts">
import UiSelect from './UiSelect.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import RepoPanel from './RepoPanel.vue'
import CommitPanel from './CommitPanel.vue'
import ChangesPanel from './ChangesPanel.vue'
import GraphPanel from './GraphPanel.vue'
import DiffPanel from './DiffPanel.vue'
import TerminalPanel from './TerminalPanel.vue'
import { terminalRequest } from '../ui/terminal'
import { prefs, readJson } from '../lib/storage'
import { endColDrag, startColDrag } from '../ui/colDrag'
import { app, savePanels } from '../store'

const panels = {
  repo: RepoPanel, commit: CommitPanel, changes: ChangesPanel, graph: GraphPanel, diff: DiffPanel, terminal: TerminalPanel,
}
type Panel = keyof typeof panels
type Mode = 'single' | 'double' | 'triple'
const names: Record<Panel, string> = { repo: '仓库', commit: '提交', changes: '更改', graph: '提交图', diff: '差异', terminal: '终端' }
const defaults: Record<Mode, Panel[][]> = {
  single: [['repo', 'commit', 'changes', 'graph', 'diff', 'terminal']],
  double: [['repo', 'commit'], ['changes', 'graph'], ['diff', 'terminal']],
  triple: [['repo'], ['commit', 'changes', 'graph'], ['diff', 'terminal']],
}

interface StackSizing { weights: Partial<Record<Panel, number>>; heightScale: number }
interface LayoutPreference {
  columns: Panel[][]
  widths?: number[]
  stackSizes?: Record<string, StackSizing>
  rowHeights?: number[]
}
interface CustomLayout extends LayoutPreference { mode: Mode; widths: number[] }
interface LayoutSettings { automatic: boolean; custom: CustomLayout | null }
const key = 'gp-workbench-layout-v2'
const allPanels = Object.keys(panels) as Panel[]
const modeForWidth = (): Mode => window.innerWidth <= 820 ? 'single' : window.innerWidth < 1680 ? 'double' : 'triple'
const sideCount = (mode: Mode, columns: Panel[][]) => columns.length - (mode === 'double' ? 1 : 0)

function migrateTerminal(columns: unknown, stackSizes?: Record<string, StackSizing>) {
  if (!Array.isArray(columns) || !columns.every(Array.isArray)) return
  const ids = columns.flat()
  if (ids.length === allPanels.length - 1 && !ids.includes('terminal')
      && allPanels.filter(id => id !== 'terminal').every(id => ids.filter(item => item === id).length === 1)) {
    const stack = columns.find(column => column.includes('diff'))
    if (!stack) return
    const oldSizing = stackSizes?.[[...stack].sort().join('|')]
    stack.push('terminal')
    if (oldSizing && stackSizes) {
      stackSizes[[...stack].sort().join('|')] = { ...oldSizing,
        weights: { ...oldSizing.weights, terminal: oldSizing.weights.diff || 1 / stack.length } }
    }
  }
}
function validColumns(mode: Mode, columns: unknown): columns is Panel[][] {
  if (!Array.isArray(columns) || !columns.every(Array.isArray)) return false
  const count = sideCount(mode, columns)
  if (count < 1 || count > allPanels.length) return false
  const ids = columns.flat()
  return ids.length === allPanels.length && allPanels.every(id => ids.filter(item => item === id).length === 1)
}
function validWidths(widths: unknown, count: number): widths is number[] {
  return Array.isArray(widths) && widths.length === count && widths.every(w => Number.isFinite(w) && w >= 0)
    && widths.some(w => w > 0)
}
function compactColumns(mode: Mode, columns: Panel[][], widths?: number[]): LayoutPreference {
  const sides = columns.slice(0, sideCount(mode, columns))
  const bottom = mode === 'double' ? columns[columns.length - 1] : []
  const occupied = sides.filter(column => column.length)
  if (!occupied.length) return { columns: [bottom, []], widths: [1] }
  const remainingWidths = widths?.filter((_, index) => sides[index].length)
  return {
    columns: mode === 'double' ? [...occupied, bottom] : occupied,
    widths: validWidths(remainingWidths, occupied.length) ? remainingWidths : undefined,
  }
}
function normalizeCustom(mode: Mode, preference: LayoutPreference): CustomLayout {
  const valid = validWidths(preference.widths, sideCount(mode, preference.columns)) ? preference.widths : undefined
  const result = compactColumns(mode, preference.columns, valid)
  const count = sideCount(mode, result.columns)
  const widths = result.widths || Array.from({ length: count }, () => 1 / count)
  const total = widths.reduce((sum, width) => sum + width, 0)
  const stackSizes: Record<string, StackSizing> = {}
  for (const [key, value] of Object.entries(preference.stackSizes || {})) {
    if (value && Number.isFinite(value.heightScale) && value.heightScale > 0 && value.weights
        && Object.values(value.weights).every(weight => Number.isFinite(weight) && weight >= 0)) {
      stackSizes[key] = value
    }
  }
  return { mode, columns: result.columns.map(column => [...column]), widths: widths.map(width => width / total),
    stackSizes, rowHeights: validWidths(preference.rowHeights, 2) ? preference.rowHeights : undefined }
}
function initialSettings(): LayoutSettings {
  const saved = readJson<LayoutSettings | null>(key, null)
  if (saved) {
    const custom = saved.custom
    migrateTerminal(custom?.columns, custom?.stackSizes)
    if (custom && Object.hasOwn(defaults, custom.mode) && validColumns(custom.mode, custom.columns)) {
      return { automatic: saved.automatic !== false, custom: normalizeCustom(custom.mode, custom) }
    }
    return { automatic: true, custom: null }
  }
  // Migrate the previous per-window-width layouts, preferring the one the user is
  // currently viewing when more than one was customized.
  const previous = readJson<Partial<Record<Mode, LayoutPreference>>>('gp-workbench-layout', {})
  const current = modeForWidth()
  const modes = Object.keys(defaults) as Mode[]
  const ordered = [current, ...modes.filter(mode => mode !== current).sort((a, b) =>
    Math.abs(modes.indexOf(a) - modes.indexOf(current)) - Math.abs(modes.indexOf(b) - modes.indexOf(current)))]
  for (const mode of ordered) {
    const preference = previous[mode]
    migrateTerminal(preference?.columns, preference?.stackSizes)
    if (!preference || !validColumns(mode, preference.columns)) continue
    const widths = validWidths(preference.widths, sideCount(mode, preference.columns)) ? preference.widths : undefined
    if (widths || JSON.stringify(preference.columns) !== JSON.stringify(defaults[mode])) {
      return { automatic: false, custom: normalizeCustom(mode, { columns: preference.columns, widths }) }
    }
  }
  const legacy = readJson<Record<string, number>>('gp-col-widths', {})
  if (Number.isFinite(legacy['--repo-w']) || Number.isFinite(legacy['--main-w'])) {
    const total = Math.max(window.innerWidth - 40, 1640)
    const left = Math.max(0, legacy['--repo-w'] ?? 340)
    const middle = Math.max(0, legacy['--main-w'] ?? 520)
    return { automatic: false, custom: normalizeCustom('triple', {
      columns: defaults.triple, widths: [left, middle, Math.max(0, total - left - middle)],
    }) }
  }
  return { automatic: true, custom: null }
}
const settings = ref<LayoutSettings>(initialSettings())
const save = () => prefs.setItem(key, JSON.stringify(settings.value))
const viewportMode = ref<Mode>(modeForWidth())
const mode = computed(() => !settings.value.automatic && settings.value.custom
  ? settings.value.custom.mode : viewportMode.value)
const columns = computed(() => !settings.value.automatic && settings.value.custom
  ? settings.value.custom.columns : defaults[mode.value])
const layout = ref<HTMLElement>()
const layoutWidth = ref(0)
const screenHeight = ref(Math.max(1, window.innerHeight - 52))
const gap = 6
const count = computed(() => sideCount(mode.value, columns.value))
const available = computed(() => Math.max(1, layoutWidth.value - gap * (count.value - 1)))

function defaultWidths(): number[] {
  if (count.value === 2) return [0.4, 0.6]
  if (count.value !== 3) return Array.from({ length: count.value }, () => 1 / count.value)
  const total = Math.max(1640, available.value)
  return [340 / total, 520 / total, 1 - 860 / total]
}
const shares = computed(() => !settings.value.automatic && settings.value.custom
  ? settings.value.custom.widths : defaultWidths())

function applyCustom(preference: LayoutPreference) {
  const current = settings.value.automatic ? undefined : settings.value.custom
  settings.value = { automatic: false, custom: normalizeCustom(mode.value, {
    ...preference, stackSizes: preference.stackSizes ?? current?.stackSizes,
    rowHeights: preference.rowHeights ?? current?.rowHeights,
  }) }
}
function editableLayout(): CustomLayout {
  if (settings.value.automatic || !settings.value.custom) {
    applyCustom({ columns: columns.value, widths: shares.value })
  }
  return settings.value.custom!
}
function selectLayout(value: string) {
  finishResize?.()
  endCardDrag()
  const automatic = value === 'auto'
  if (!automatic && !settings.value.custom) {
    applyCustom({ columns: columns.value, widths: shares.value })
  } else settings.value.automatic = automatic
  save()
  nextTick(() => { measure(); endColDrag() })
}
const gridColumns = computed(() => shares.value.map(fraction => `minmax(0,${fraction}fr)`).join(` ${gap}px `))
const activeCustom = computed(() => settings.value.automatic ? null : settings.value.custom)
const hasBottom = computed(() => mode.value === 'double' && !!columns.value[count.value]?.length)
const rowHeights = computed(() => hasBottom.value ? activeCustom.value?.rowHeights : undefined)
const gridRows = computed(() => {
  if (!hasBottom.value) return undefined
  const terminalInBottom = app.panels.terminal && columns.value[count.value]?.includes('terminal')
  const sizes = rowHeights.value || (terminalInBottom ? [5, 4] : [5, 2])
  return `minmax(0,${sizes[0]}fr) 6px minmax(0,${sizes[1]}fr)`
})
const stackKey = (cards: Panel[]) => [...cards].sort().join('|')
function stackSizing(cards: Panel[]) {
  return cards.length ? activeCustom.value?.stackSizes?.[stackKey(cards)] : undefined
}
function placement(column: number) {
  const bottom = mode.value === 'double' && column === count.value
  return {
    gridColumn: bottom ? '1 / -1' : String(column * 2 + 1),
    gridRow: bottom ? '3' : '1',
  }
}
const hidden = (column: number) => (column < count.value && shares.value[column] === 0)
  || rowHeights.value?.[column === count.value ? 1 : 0] === 0
function cardWeight(cards: Panel[], panel: Panel) {
  const weights = stackSizing(cards)?.weights
  return weights && cards.some(card => (weights[card] ?? 0) > 0) ? weights[panel] : undefined
}
function cardStyle(cards: Panel[], panel: Panel) {
  const weight = cardWeight(cards, panel)
  if (weight === undefined) return {}
  const total = cards.reduce((sum, card) => {
    const expanded = app.panels[card] ?? (card !== 'commit' && card !== 'terminal')
    return sum + (expanded ? cardWeight(cards, card) || 0 : 0)
  }, 0)
  return { '--card-weight': total > 0 ? weight / total : weight }
}

// Panel instances are mounted once and moved into their slots, keeping scroll positions,
// expanded file trees and the diff viewer intact when a card is rearranged.
const slots = shallowReactive<Partial<Record<Panel, HTMLElement>>>({})
function setSlot(panel: Panel, element: Element | ComponentPublicInstance | null) {
  if (element instanceof HTMLElement) slots[panel] = element
}
const ready = ref(false)
let observer: ResizeObserver | undefined
function measure() {
  if (layout.value) layoutWidth.value = layout.value.clientWidth
  screenHeight.value = Math.max(1, layout.value?.clientHeight || window.innerHeight - 52)
}
function onResize() {
  const previous = mode.value
  const next = modeForWidth()
  if (settings.value.automatic && next !== previous) {
    finishResize?.()
    endCardDrag()
  }
  viewportMode.value = next
  if (mode.value !== previous) nextTick(() => { measure(); endColDrag() })
  else measure()
}

function resizePair(index: number, start: number[], pixels: number, width: number) {
  const combined = start[index] + start[index + 1]
  const left = Math.max(0, Math.min(combined, start[index] + pixels / width))
  const next = [...start]
  next[index] = left
  next[index + 1] = combined - left
  if (next.every((value, i) => value === shares.value[i])) return
  if (!settings.value.automatic && settings.value.custom) settings.value.custom.widths = next
  else applyCustom({ columns: columns.value, widths: next })
}
let finishResize: (() => void) | undefined
function startPointerResize(e: PointerEvent, axis: 'x' | 'y', apply: (delta: number) => void) {
  if (e.button !== 0 || finishResize) return
  e.preventDefault()
  const handle = e.currentTarget as HTMLElement
  const coordinate = (ev: PointerEvent) => axis === 'x' ? ev.clientX : ev.clientY
  const start = coordinate(e)
  const table = axis === 'x' ? layout.value?.querySelector<HTMLElement>('#diff-view table.diff') : undefined
  if (table) table.style.width = table.getBoundingClientRect().width + 'px'
  handle.setPointerCapture(e.pointerId)
  handle.classList.add('dragging')
  const bodyClass = axis === 'x' ? 'col-resizing' : 'row-resizing'
  document.body.classList.add(bodyClass)
  startColDrag()
  let point = start, frame = 0
  const paint = () => { frame = 0; apply(point - start) }
  const move = (ev: PointerEvent) => {
    point = coordinate(ev)
    if (!frame) frame = requestAnimationFrame(paint)
  }
  const finish = () => {
    if (!finishResize) return
    if (frame) { cancelAnimationFrame(frame); paint() }
    finishResize = undefined
    handle.classList.remove('dragging')
    document.body.classList.remove(bodyClass)
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    handle.removeEventListener('pointercancel', finish)
    handle.removeEventListener('lostpointercapture', finish)
    if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
    if (table) table.style.width = ''
    save()
    nextTick(endColDrag)
  }
  const up = (ev: PointerEvent) => { point = coordinate(ev); if (!frame) frame = requestAnimationFrame(paint); finish() }
  finishResize = finish
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', finish)
  handle.addEventListener('lostpointercapture', finish)
}
function startResize(e: PointerEvent, index: number) {
  measure()
  const start = [...shares.value], width = available.value
  startPointerResize(e, 'x', delta => resizePair(index, start, delta, width))
}
function resetWidths() {
  if (!settings.value.automatic) applyCustom({ columns: columns.value, widths: defaultWidths() })
  save()
  nextTick(endColDrag)
}
function nudge(event: KeyboardEvent, index: number) {
  const distance = event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20
    : event.key === 'Home' ? -available.value : event.key === 'End' ? available.value : 0
  if (event.key === 'Enter') { event.preventDefault(); resetWidths(); return }
  if (!distance) return
  event.preventDefault()
  resizePair(index, [...shares.value], distance, available.value)
  save()
  nextTick(endColDrag)
}

function adjustedPair(start: number[], index: number, delta: number): number[] {
  const combined = start[index] + start[index + 1]
  const first = Math.max(0, Math.min(combined, start[index] + delta))
  const sizes = [...start]
  sizes[index] = first
  sizes[index + 1] = combined - first
  return sizes
}
function stackResize(column: number, index: number) {
  const cards = [...columns.value[column]]
  const start = cards.map(panel => slots[panel]?.getBoundingClientRect().height || 0)
  const element = slots[cards[0]]?.parentElement
  const scale = (element?.getBoundingClientRect().height || screenHeight.value) / screenHeight.value
  const total = start.reduce((sum, size) => sum + size, 0)
  let moved = false
  return (delta: number) => {
    if ((!delta && !moved) || !total) return
    moved = true
    const next = adjustedPair(start, index, delta)
    // A drag through a collapsed card's boundary opens that card so its content
    // can use the new height. Other collapsed cards still keep their title height.
    for (const panel of cards.slice(index, index + 2)) {
      if (slots[panel]?.querySelector('section[data-collapsed]')) {
        app.panels[panel] = true
        savePanels()
      }
    }
    const custom = editableLayout()
    const weights = Object.fromEntries(cards.map((panel, i) => [panel, next[i] / total]))
    ;(custom.stackSizes ||= {})[stackKey(cards)] = { weights, heightScale: scale || 1 }
  }
}
function startCardResize(event: PointerEvent, column: number, index: number) {
  startPointerResize(event, 'y', stackResize(column, index))
}
function resetCardSizes(column: number) {
  if (activeCustom.value?.stackSizes) delete editableLayout().stackSizes![stackKey(columns.value[column])]
  save()
  nextTick(endColDrag)
}
function rowResize() {
  const top = [...(layout.value?.querySelectorAll<HTMLElement>('.workspace-column:not(.full-width)') || [])]
  const bottom = layout.value?.querySelector<HTMLElement>('.workspace-column.full-width')
  const start = [Math.max(0, ...top.map(column => column.getBoundingClientRect().height)),
    bottom?.getBoundingClientRect().height || 0]
  const height = screenHeight.value
  let moved = false
  return (delta: number) => {
    if (!delta && !moved) return
    moved = true
    editableLayout().rowHeights = adjustedPair(start, 0, delta).map(size => size / height)
  }
}
function startRowResize(event: PointerEvent) {
  startPointerResize(event, 'y', rowResize())
}
function resetRowSizes() {
  if (activeCustom.value) delete editableLayout().rowHeights
  save()
  nextTick(endColDrag)
}
function nudgeHeight(event: KeyboardEvent, resize: () => (delta: number) => void, reset: () => void) {
  if (event.key === 'Enter') {
    event.preventDefault()
    reset()
    return
  }
  const distance = event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20
    : event.key === 'Home' ? -100000 : event.key === 'End' ? 100000 : 0
  if (!distance) return
  event.preventDefault()
  resize()(distance)
  save()
  nextTick(endColDrag)
}

const dragged = ref<Panel | null>(null)
const target = ref<{ column: number; index: number; split?: 'left' | 'right' } | null>(null)
function startCardDrag(event: DragEvent) {
  const grip = (event.target as HTMLElement).closest('.card-grip')
  const panel = grip?.closest<HTMLElement>('[data-card]')?.dataset.card as Panel | undefined
  if (!panel || !event.dataTransfer) return
  dragged.value = panel
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', panel)
}
function dragOver(event: DragEvent) {
  if (!dragged.value) return
  const column = (event.target as HTMLElement).closest<HTMLElement>('[data-column]')
  if (!column) { target.value = null; return }
  const number = Number(column.dataset.column)
  if (hidden(number)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  if (number < count.value) {
    const bounds = column.getBoundingClientRect()
    const edge = Math.min(72, bounds.width * 0.2)
    if (event.clientX <= bounds.left + edge || event.clientX >= bounds.right - edge) {
      target.value = { column: number, index: 0, split: event.clientX <= bounds.left + edge ? 'left' : 'right' }
      return
    }
  }
  const cards = [...column.querySelectorAll<HTMLElement>(':scope > .panel-slot')]
  const first = cards.findIndex(card => {
    const bounds = card.getBoundingClientRect()
    return event.clientY < bounds.top + bounds.height / 2
  })
  target.value = { column: number, index: first < 0 ? cards.length : first }
}
function dropCard(event: DragEvent) {
  if (!dragged.value || !target.value) return
  event.preventDefault()
  const panel = dragged.value
  const { column, index, split } = target.value
  const rearranged = columns.value.map(cards => [...cards])
  const source = rearranged.findIndex(cards => cards.includes(panel))
  if (source >= 0) {
    const old = rearranged[source].indexOf(panel)
    rearranged[source].splice(old, 1)
    const widths = [...shares.value]
    if (split && column < count.value) {
      const insert = column + (split === 'right' ? 1 : 0)
      widths[column] /= 2
      widths.splice(insert, 0, widths[column])
      rearranged.splice(insert, 0, [panel])
    } else {
      rearranged[column].splice(source === column && old < index ? index - 1 : index, 0, panel)
    }
    const next = compactColumns(mode.value, rearranged, widths)
    if (JSON.stringify(next.columns) !== JSON.stringify(columns.value)) {
      applyCustom(next)
      save()
      nextTick(() => requestAnimationFrame(endColDrag))
    }
  }
  endCardDrag()
}
function endCardDrag() {
  dragged.value = null
  target.value = null
}

watch(() => terminalRequest.seq, async () => {
  const column = columns.value.findIndex(cards => cards.includes('terminal'))
  if (column < 0) return
  if (activeCustom.value) {
    if (column < count.value && shares.value[column] === 0) {
      activeCustom.value.widths = defaultWidths()
    }
    if (rowHeights.value?.[column === count.value ? 1 : 0] === 0) delete activeCustom.value.rowHeights
    const sizing = stackSizing(columns.value[column])
    if (sizing?.weights.terminal === 0) delete activeCustom.value.stackSizes![stackKey(columns.value[column])]
    save()
  }
  await nextTick()
  slots.terminal?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})

onMounted(() => {
  measure()
  ready.value = true
  save()
  observer = new ResizeObserver(measure)
  if (layout.value) observer.observe(layout.value)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  finishResize?.()
  observer?.disconnect()
  window.removeEventListener('resize', onResize)
})
</script>

<template>
  <Teleport to="#layout-mode-control">
    <UiSelect id="layout-mode" class="mini" aria-label="布局方式" :model-value="settings.automatic ? 'auto' : 'custom'"
              data-tooltip="自动布局随窗口调整卡片位置，自定义布局保留卡片位置和列宽比例"
              :options="[{ value: 'auto', label: '自动布局' }, { value: 'custom', label: '自定义布局' }]" @change="selectLayout" />
  </Teleport>
  <div ref="layout" class="layout" :class="['layout--' + mode, { 'card-dragging': dragged, 'multiple-columns': count > 1 }]"
       :style="{ gridTemplateColumns: gridColumns, gridTemplateRows: gridRows }" @dragstart="startCardDrag" @dragover="dragOver"
       @drop="dropCard" @dragend="endCardDrag">
    <div v-for="(column, i) in columns" :key="i"
         :data-column="i" class="col workspace-column" :style="placement(i)"
         :class="{ 'column-hidden': hidden(i), 'full-width': mode === 'double' && i === count,
                   'column-empty': !column.length, 'drop-empty': target?.column === i && !column.length,
                   'resized-stack': !!stackSizing(column), 'resized-row': !!rowHeights }"
         :aria-hidden="hidden(i) || undefined">
      <template v-for="(panel, position) in column" :key="panel">
        <div :ref="element => setSlot(panel, element)" class="panel-slot" :data-card="panel" :style="cardStyle(column, panel)"
             :class="{ 'drag-source': dragged === panel, 'resized-card': cardWeight(column, panel) !== undefined,
                       'height-hidden': cardWeight(column, panel) === 0,
                       'drop-before': !target?.split && target?.column === i && target.index === position,
                       'drop-after': !target?.split && target?.column === i && target.index === column.length && position === column.length - 1 }">
        </div>
        <div v-if="position < column.length - 1" class="row-resizer card-resizer" :data-after="panel"
             role="separator" aria-orientation="horizontal" :aria-label="'调整' + names[panel] + '与' + names[column[position + 1]] + '之间的高度'"
             tabindex="0" data-tooltip="上下拖动调整卡片高度，双击恢复默认"
             @pointerdown="startCardResize($event, i, position)" @dblclick="resetCardSizes(i)"
             @keydown="nudgeHeight($event, () => stackResize(i, position), () => resetCardSizes(i))">
        </div>
      </template>
      <span v-if="!column.length && dragged && !hidden(i)" class="drop-hint">拖到此处</span>
      <template v-if="dragged && i < count && !hidden(i)">
        <div class="split-guide split-left" :class="{ active: target?.column === i && target.split === 'left' }">
          <span>新建左列</span>
        </div>
        <div class="split-guide split-right" :class="{ active: target?.column === i && target.split === 'right' }">
          <span>新建右列</span>
        </div>
      </template>
    </div>
    <div v-if="hasBottom" class="row-resizer layout-row-resizer" role="separator" aria-orientation="horizontal"
         aria-label="调整上下布局高度" tabindex="0" data-tooltip="上下拖动调整布局高度，双击恢复默认"
         @pointerdown="startRowResize" @dblclick="resetRowSizes"
         @keydown="nudgeHeight($event, rowResize, resetRowSizes)">
    </div>
    <div v-for="i in count - 1" :key="'separator-' + i" class="col-resizer" :class="{ 'row-hidden': rowHeights?.[0] === 0 }"
         :style="{ gridColumn: String(i * 2), gridRow: '1' }"
         role="separator" aria-orientation="vertical" :aria-label="'调整第 ' + i + ' 条分隔线'"
         tabindex="0" data-tooltip="拖动调整宽度，拖到边缘隐藏，双击恢复"
         @pointerdown="startResize($event, i - 1)" @dblclick="resetWidths" @keydown="nudge($event, i - 1)">
    </div>
  </div>
  <template v-if="ready">
    <Teleport v-for="panel in allPanels" :key="panel" :to="slots[panel] || 'body'" :disabled="!slots[panel]">
      <component :is="panels[panel]">
        <template #grip>
          <span class="card-grip" draggable="true" :data-tooltip="'拖动' + names[panel] + '卡片，可上下排序或移到左右列'" :aria-label="'拖动' + names[panel] + '卡片'"><i></i></span>
        </template>
      </component>
    </Teleport>
  </template>
</template>
