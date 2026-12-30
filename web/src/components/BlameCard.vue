<script setup lang="ts">
/* Card for the line blame tag in the 差异 panel ("作者，时间 · 分支 · 描述" at the end of a
   clicked line). Clicking the description opens the card; clicking it again, clicking
   elsewhere, pressing Esc or scrolling closes it. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { absolute, relative } from '../lib/format'
import { notice } from '../store'
import { blameCard, hideBlame } from '../ui/blameCard'

const card = ref<HTMLElement>()
const style = ref<Record<string, string>>({})
const b = computed(() => blameCard.info)
const subject = computed(() => b.value?.message?.split('\n')[0] || b.value?.summary || '')
const body = computed(() => b.value?.message?.split('\n').slice(1).join('\n').trim() || '')

function copy() {
  const h = b.value!.hash
  navigator.clipboard?.writeText(h).then(() => notice('已复制 ' + h.slice(0, 7), true))
}

// Below the tag, left-aligned with it; above it when there is no room below; kept on screen.
async function place() {
  const anchor = blameCard.anchor, el = card.value
  if (!anchor || !el) return
  style.value = { display: 'block', visibility: 'hidden' }
  await nextTick()
  const r = anchor.getBoundingClientRect()
  const w = el.offsetWidth, h = el.offsetHeight
  const left = Math.max(10, Math.min(r.left, innerWidth - w - 10))
  let top = r.bottom + 6
  if (top + h > innerHeight - 10) top = Math.max(10, r.top - h - 6)
  style.value = { display: 'block', left: left + 'px', top: top + 'px' }
}
watch(() => [blameCard.info, blameCard.anchor], () => { if (blameCard.info) place(); else style.value = {} })

function onDocClick(event: MouseEvent) {
  if (!blameCard.info) return
  const target = event.target as Node
  if (card.value?.contains(target) || blameCard.anchor?.contains(target)) return
  hideBlame()
}
onMounted(() => document.addEventListener('click', onDocClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div class="blame-card" ref="card" role="tooltip" :style="style">
    <template v-if="b">
      <template v-if="b.uncommitted">
        <div class="bc-pending">{{ b.staged ? '已暂存，尚未提交' : '尚未提交的改动' }}</div>
        <div class="bc-note">{{ b.staged ? '这一行在暂存区里，还没有提交' : '这一行是工作区里还没有提交的改动' }}</div>
      </template>
      <template v-else>
        <div class="bc-head">
          <span class="bc-avatar" aria-hidden="true">{{ (b.author || '?').slice(0, 1).toUpperCase() }}</span>
          <span class="bc-who">
            <span class="bc-author">{{ b.author }}</span>
            <span v-if="b.email" class="bc-email">{{ b.email }}</span>
          </span>
          <span class="bc-when" :data-tooltip="absolute(b.ts)">{{ relative(b.ts) }}</span>
        </div>
        <div class="bc-subject">{{ subject }}</div>
        <div v-if="body" class="bc-body">{{ body }}</div>
        <div class="bc-foot">
          <span class="bc-chip bc-branch" data-tooltip="分支（按提交图推断）">
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M5 3v7.5M5 10.5a2 2 0 1 0 0 .01M11 5.5a2 2 0 1 0 0-.01M11 5.5c0 3-6 2-6 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            {{ b.branch || '未知分支' }}
          </span>
          <button class="bc-chip bc-hash" data-tooltip="复制完整提交哈希" @click.stop="copy">
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><circle cx="8" cy="8" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 8h3.9M10.6 8h3.9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            {{ b.hash.slice(0, 7) }}
          </button>
          <span class="bc-date">{{ absolute(b.ts) }}</span>
        </div>
      </template>
    </template>
  </div>
</template>
