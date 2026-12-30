<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { detail, isHeadCommit, openCommitFile, resetHard, rollback, toggleCommit, viewCommit } from '../actions'
import { onColDragEnd } from '../ui/colDrag'
import { graphDate } from '../lib/format'
import { LANE_W, laneX, layoutGraph, moreRefsTitle, refItems, rowDot, rowLines, ROW_H, type GraphRow } from '../lib/graph'
import type { Commit } from '../lib/types'
import { app, graphBranch } from '../store'
import { usePanel } from '../ui/panel'
import { hideTip, scheduleHide, scheduleTip } from '../ui/tip'
import FilePath from './FilePath.vue'

const { open, toggle } = usePanel('graph')
const box = ref<HTMLElement>()

const layout = computed(() => {
  const s = app.state
  if (!s?.history.length) return []
  return layoutGraph(s.history, s.remotes, s.branch)
})
watch(layout, rows => { graphBranch.map = new Map(rows.map(g => [g.commit.hash, g.branch])) }, { immediate: true })
const width = computed(() => {
  const rows = layout.value
  const maxLanes = Math.max(1, ...rows.map(g => Math.max(g.before.length, g.after.length, g.col + 1)))
  return Math.min(maxLanes, 12) * LANE_W
})
const detached = computed(() => !!app.state && !app.state.branch)
const refsOf = (g: GraphRow) => refItems(g.commit.refs, app.state?.remotes || [])
const showBranch = (g: GraphRow) => !refsOf(g).some(it => it.name === g.branch)

const CLOUD = 'M4.5 12h7a2.5 2.5 0 0 0 .4-4.97A3.5 3.5 0 0 0 5.1 6.2 2.9 2.9 0 0 0 4.5 12Z'
const TAG = 'M2 3.5v4l6 6 5.5-5.5-6-6H3.5ZM5 5.2a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z'

function viewTitle(c: Commit) {
  return isHeadCommit(c) ? '当前检出的就是这个提交' : '切到此版本（git switch --no-overwrite-ignore --detach ' + c.short + '）：查看当时的代码，不产生任何更改；看完点分支栏的「回到分支」'
}
function rollbackTitle(c: Commit) {
  return isHeadCommit(c) ? '当前就在这个提交，无需回滚' : detached.value ? '正在查看旧版本，请先回到分支再回滚'
    : '回滚（git restore --source ' + c.short + ' --worktree -- .）：把工作区代码恢复到此版本，多出来的改动会成为待提交的变更'
}
function onEnter(event: MouseEvent, hash: string) {
  scheduleTip(event.currentTarget as HTMLElement, () => detail(hash))
}
function onCommitClick(hash: string) {
  hideTip()
  toggleCommit(hash)
}

// Indent each expanded file list to the left edge of its commit's title, so files never sit
// left of (outdented from) the commit they belong to.
function alignCommitFiles() {
  for (const list of box.value?.querySelectorAll<HTMLElement>('.c-files') || []) {
    const row = list.previousElementSibling
    const title = row?.querySelector('.g-title-cell')
    if (!row || !title) continue
    const offset = title.getBoundingClientRect().left - row.getBoundingClientRect().left
    list.style.setProperty('--indent', Math.max(offset, 14) + 'px')
  }
}
watch(() => [app.openCommits.size, layout.value, open.value], () => nextTick(alignCommitFiles))
const offDragEnd = onColDragEnd(alignCommitFiles)
onMounted(alignCommitFiles)
watch(() => [app.repo, open.value], hideTip)
onBeforeUnmount(() => { offDragEnd(); hideTip() })
defineExpose({ alignCommitFiles })
</script>

<template>
  <section class="graph-box" data-panel="graph" :data-collapsed="open ? undefined : ''">
    <div class="head">
      <slot name="grip" />
      <button class="ptoggle" :aria-expanded="open" @click.stop="toggle"><span class="caret" aria-hidden="true">▾</span>提交图</button>
      <span id="graph-count" class="count">{{ layout.length || '' }}</span>
      <small class="push hint-text">点击提交展开文件，悬停看详情</small>
    </div>
    <div id="history" ref="box" class="scroll" aria-label="提交图" @scroll="hideTip">
      <p v-if="app.state && !layout.length" class="empty">暂无提交</p>
      <template v-for="g in layout" :key="g.commit.hash">
        <div class="graph-row" :class="{ open: app.openCommits.has(g.commit.hash), viewing: detached && isHeadCommit(g.commit) }"
             tabindex="0" :data-hash="g.commit.hash" @click="onCommitClick(g.commit.hash)" @keydown.enter.self.prevent="onCommitClick(g.commit.hash)"
             @mouseenter="onEnter($event, g.commit.hash)" @mouseleave="scheduleHide">
          <span class="graph-rail" :style="{ width: width + 'px' }">
            <svg class="graph-svg" :width="width" :height="ROW_H" :viewBox="`0 0 ${width} ${ROW_H}`" aria-hidden="true">
              <path v-for="(l, i) in rowLines(g)" :key="i" :d="l.d" :stroke="l.color" stroke-width="1.6" fill="none" stroke-linecap="round" />
              <circle v-bind="rowDot(g)" />
            </svg>
          </span>
          <span v-if="detached && isHeadCommit(g.commit)" class="ref ref-current ref-viewing">查看中</span>
          <span class="g-title-cell">
            <span class="g-title">{{ g.commit.title }}</span>
            <span class="g-actions">
              <button class="mini g-roll" :data-tooltip="viewTitle(g.commit)" :aria-label="viewTitle(g.commit)"
                      :disabled="app.busy || isHeadCommit(g.commit)" @click.stop="viewCommit(g.commit)">切到此版本</button>
              <button class="mini g-roll" :data-tooltip="rollbackTitle(g.commit)" :aria-label="rollbackTitle(g.commit)"
                      :disabled="app.busy || isHeadCommit(g.commit) || detached" @click.stop="rollback(g.commit)" @keydown.enter.stop>回滚</button>
              <button class="mini g-roll g-reset" data-tooltip="重置到此版本（git reset --hard）：移动当前分支并丢弃未提交的跟踪文件改动"
                      :disabled="app.busy || detached" @click.stop="resetHard(g.commit)" @keydown.enter.stop>重置到此版本</button>
            </span>
          </span>
          <span v-if="refsOf(g).length" class="refs" :style="{ '--lane': g.color }">
            <span v-for="it in refsOf(g).slice(0, 2)" :key="it.name" class="ref" :class="{ 'ref-current': it.current, 'ref-tag': it.tag }" :data-tooltip="it.title">
              <svg v-if="it.tag || it.remoteOnly" class="ref-ico" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                <path v-if="it.tag" :d="TAG" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
                <path v-else :d="CLOUD" fill="currentColor" />
              </svg>
              <span class="ref-name">{{ it.name }}</span>
              <svg v-if="it.remotes.length && !it.remoteOnly" class="ref-ico" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path :d="CLOUD" fill="currentColor" /></svg>
            </span>
            <span v-if="refsOf(g).length > 2" class="ref ref-more" :data-tooltip="moreRefsTitle(refsOf(g).slice(2))">+{{ refsOf(g).length - 2 }}</span>
          </span>
          <span v-if="showBranch(g)" class="g-branch" :style="{ '--lane': g.color }" :data-tooltip="g.branch ? '提交分支（按提交图推断）：' + g.branch : '无法推断提交分支'">{{ g.branch || '—' }}</span>
          <span class="g-author">{{ g.commit.author }}</span>
          <span class="g-date" :data-tooltip="g.commit.date">{{ graphDate(g.commit.date) }}</span>
        </div>
        <div v-if="app.openCommits.has(g.commit.hash)" class="c-files">
          <!-- Keep every lane drawn straight down beside the expanded file list. -->
          <span class="graph-rail graph-rail-fill" :style="{ width: width + 'px' }">
            <svg class="graph-svg graph-fill" :width="width" height="10" :viewBox="`0 0 ${width} 10`" preserveAspectRatio="none" aria-hidden="true">
              <template v-for="(l, i) in (g.last ? [] : g.after)" :key="i">
                <path v-if="l" :d="`M${laneX(i)} 0 L${laneX(i)} 10`" :stroke="l.color" stroke-width="1.6" fill="none" vector-effect="non-scaling-stroke" />
              </template>
            </svg>
          </span>
          <template v-for="info in [app.openCommits.get(g.commit.hash)!]" :key="info.hash">
            <p v-if="!info.files.length" class="empty">这个提交没有文件改动</p>
            <div v-for="f in info.files" :key="f.path" class="file" :class="{ active: app.activeKey === 'commit:' + info.hash + ':' + f.path }"
                 tabindex="0" @click.stop="openCommitFile(info, f.path)" @keydown.enter="openCommitFile(info, f.path)">
              <span class="tag" :class="f.status">{{ f.status }}</span>
              <FilePath :path="f.path" :old="f.old" />
              <span v-if="f.add !== null || f.del !== null" class="stat"><span class="a">+{{ f.add ?? 0 }}</span><span class="d">−{{ f.del ?? 0 }}</span></span>
              <span v-else class="stat muted">二进制</span>
            </div>
          </template>
        </div>
      </template>
    </div>
  </section>
</template>
