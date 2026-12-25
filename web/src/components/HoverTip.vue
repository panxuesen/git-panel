<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { absolute, relative } from '../lib/format'
import { notice } from '../store'
import { hideTip, tip } from '../ui/tip'

const card = ref<HTMLElement>()
const style = ref<Record<string, string>>({})
const info = computed(() => tip.info)
const subject = computed(() => info.value?.message.split('\n')[0] || '')
const body = computed(() => info.value?.message.split('\n').slice(1).join('\n').trim() || '')

function copy() {
  const h = info.value!.hash
  navigator.clipboard?.writeText(h).then(() => notice('已复制 ' + h.slice(0, 7), true))
}

// Prefer unused space after or before the visible commit list. In a long list,
// keep the selected row and three neighboring commits on either side uncovered.
async function place() {
  const row = tip.row, el = card.value
  const history = row?.closest<HTMLElement>('#history')
  if (!row || !el || !history || !row.isConnected) return
  const graph = history.closest('section')!.getBoundingClientRect()
  const bounds = history.getBoundingClientRect()
  const margin = 10, gap = 8
  const viewportBottom = innerHeight - margin
  const listTop = Math.max(margin, bounds.top)
  const listBottom = Math.min(viewportBottom, bounds.bottom)
  const visibleRows = Array.from(history.querySelectorAll<HTMLElement>('.graph-row')).filter(item => {
    const rect = item.getBoundingClientRect()
    return rect.bottom > listTop && rect.top < listBottom
  })
  const index = visibleRows.indexOf(row)
  if (index < 0) { hideTip(); return }

  const width = Math.min(Math.max(260, graph.width - 20), 560, innerWidth - 2 * margin)
  const left = Math.max(margin, Math.min(graph.left + (graph.width - width) / 2, innerWidth - width - margin))
  style.value = { display: 'block', visibility: 'hidden', width: width + 'px' }
  await nextTick()
  if (tip.row !== row || !tip.info) return
  const height = el.offsetHeight
  const protectedTop = Math.max(listTop, visibleRows[Math.max(0, index - 3)].getBoundingClientRect().top)
  const protectedBottom = Math.min(listBottom, visibleRows[Math.min(visibleRows.length - 1, index + 3)].getBoundingClientRect().bottom)
  const first = history.firstElementChild?.getBoundingClientRect()
  const last = history.lastElementChild?.getBoundingClientRect()
  const emptyAbove = Math.max(listTop, first?.top ?? listTop) - gap
  const emptyBelow = Math.min(listBottom, last?.bottom ?? listBottom) + gap

  // Each candidate is a vertical interval outside the protected records.
  // Try the graph's own empty area first, then use the available viewport space.
  const spaces = [
    { start: emptyBelow, end: listBottom, above: false },
    { start: margin, end: emptyAbove, above: true },
    { start: protectedBottom + gap, end: viewportBottom, above: false },
    { start: margin, end: protectedTop - gap, above: true },
  ]
  const available = (space: typeof spaces[number]) => space.end - space.start
  const selected = spaces.find(space => available(space) >= height)
    ?? spaces.reduce((best, space) => available(space) > available(best) ? space : best)
  const maxHeight = Math.max(0, available(selected))
  if (maxHeight < 40) { hideTip(); return }
  const top = selected.above ? selected.end - Math.min(height, maxHeight) : selected.start
  style.value = { display: 'block', width: width + 'px', left: left + 'px', top: top + 'px', maxHeight: maxHeight + 'px' }
}
watch(() => [tip.info, tip.row], () => { if (tip.info) place(); else style.value = {} })
function onResize() { if (tip.info) place() }
function onScroll(event: Event) {
  if (tip.info && !(event.target instanceof Node && card.value?.contains(event.target))) hideTip()
}
function onDocClick(event: MouseEvent) {
  if (!tip.info) return
  const target = event.target as Node
  if (card.value?.contains(target) || tip.anchor?.contains(target)) return
  hideTip()
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && tip.info) hideTip()
}
onMounted(() => {
  window.addEventListener('resize', onResize)
  window.addEventListener('scroll', onScroll, true)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('scroll', onScroll, true)
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div id="tip" ref="card" role="tooltip" :style="style">
    <template v-if="info">
      <div class="t-head">
        <span class="t-author">{{ info.author }}</span>
        <span v-if="info.email" class="t-email">&lt;{{ info.email }}&gt;</span>
        <span>{{ relative(info.date) }}（{{ absolute(info.date) }}）</span>
        <span v-if="info.committer && info.committer !== info.author">· 提交者 {{ info.committer }}</span>
      </div>
      <div class="t-subject">{{ subject }}</div>
      <div v-if="body" class="t-body">{{ body }}</div>
      <div class="t-stat">
        已更改 {{ info.files.length }} 个文件，<span class="a">{{ info.additions }} 行插入(+)</span>，<span class="d">{{ info.deletions }} 行删除(−)</span>
      </div>
      <div class="t-foot">
        <span>{{ info.hash.slice(0, 7) }}</span>
        <button class="mini" title="复制完整提交哈希" aria-label="复制完整提交哈希" @click.stop="copy">复制</button>
        <a v-if="info.web" :href="info.web" target="_blank" rel="noopener noreferrer">在 GitHub 上打开</a>
        <span v-if="info.parents.length > 1" class="muted">合并提交 · 差异相对第一个父提交</span>
      </div>
    </template>
  </div>
</template>
