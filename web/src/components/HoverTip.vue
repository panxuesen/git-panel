<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { absolute, relative } from '../lib/format'
import { notice } from '../store'
import { keepTip, scheduleHide, tip } from '../ui/tip'

const card = ref<HTMLElement>()
const style = ref<Record<string, string>>({})
const info = computed(() => tip.info)
const subject = computed(() => info.value?.message.split('\n')[0] || '')
const body = computed(() => info.value?.message.split('\n').slice(1).join('\n').trim() || '')

function copy() {
  const h = info.value!.hash
  navigator.clipboard?.writeText(h).then(() => notice('已复制 ' + h.slice(0, 7), true))
}

// Wide layout: the 差异 panel is its own column right of the graph. Show the card there,
// level with the hovered row (it follows the mouse down the list), kept inside the panel and
// the window, so it never covers the commit list. Otherwise place it above the whole
// commit-graph card, or beside the hovered row when there is not enough room above.
async function place() {
  const row = tip.row, el = card.value
  if (!row || !el) return
  style.value = { display: 'block' }
  await nextTick()
  const r = row.getBoundingClientRect()
  const graph = document.getElementById('history')!.closest('section')!.getBoundingClientRect()
  const diff = document.getElementById('diff-panel')!.getBoundingClientRect()
  if (diff.left >= graph.right - 1 && diff.width >= 260) {
    tip.far = true
    style.value = { display: 'block', width: Math.min(560, diff.width - 20) + 'px', left: diff.left + 10 + 'px' }
    await nextTick()
    const h = el.offsetHeight
    const minTop = Math.max(10, diff.top + 6)
    const maxTop = innerHeight - h - 10
    style.value = { ...style.value, top: Math.max(minTop, Math.min(r.top - 8, maxTop)) + 'px' }
    return
  }
  tip.far = false
  const w = el.offsetWidth, h = el.offsetHeight
  let left = Math.max(10, Math.min(graph.left, innerWidth - w - 10))
  let top = graph.top - h - 6
  if (top < 10) {
    left = Math.min(r.right + 8, innerWidth - w - 10)
    if (left < r.left + 40) left = Math.max(10, r.left + 40)
    top = Math.min(Math.max(10, r.top - 8), innerHeight - h - 10)
  }
  style.value = { display: 'block', left: left + 'px', top: top + 'px' }
}
watch(() => [tip.info, tip.row], () => { if (tip.info) place(); else style.value = {} })
</script>

<template>
  <div id="tip" ref="card" role="tooltip" :style="style" @mouseenter="keepTip" @mouseleave="scheduleHide">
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
