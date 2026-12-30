<script setup lang="ts">
/* Conflict editor (VS Code style: green = current, blue = incoming). Each conflict block offers
   采用当前 / 采用传入 / 保留双方; the bar on top applies one choice to every block, or takes a
   whole side, or settles a file one side deleted. */
import { computed } from 'vue'
import { conflictCall } from '../actions'
import { painter, type HlState } from '../lib/syntax'
import type { ConflictView } from '../lib/types'
import { app } from '../store'

const props = defineProps<{ v: ConflictView }>()
const v = computed(() => props.v)

export interface CfButton { label: string; title: string; cls?: string; run: () => void }
const choices = computed(() => {
  const c = v.value, out: CfButton[] = []
  if (c.exists && !c.binary && c.blocks) {
    out.push(
      { label: '全部采用当前', title: '每一处都保留当前分支（HEAD）的内容', run: () => conflictCall('conflict_resolve', { choice: 'current', index: 'all', sha: c.sha }) },
      { label: '全部采用传入', title: '每一处都保留传入分支的内容', run: () => conflictCall('conflict_resolve', { choice: 'incoming', index: 'all', sha: c.sha }) },
      { label: '全部保留双方', title: '每一处都先放当前、再放传入的内容', run: () => conflictCall('conflict_resolve', { choice: 'both', index: 'all', sha: c.sha }) })
  }
  if (c.exists && (c.binary || c.code !== 'UU')) {
    if (c.code !== 'DU') out.push({ label: '整个文件用当前', title: '用当前分支版本的整个文件（git checkout --ours）', run: () => conflictCall('conflict_take', { side: 'ours' }) })
    if (c.code !== 'UD') out.push({ label: '整个文件用传入', title: '用传入分支版本的整个文件（git checkout --theirs）', run: () => conflictCall('conflict_take', { side: 'theirs' }) })
  }
  if (deleted.value) {
    out.push({ label: '删除文件', title: '接受删除：从仓库里删掉这个文件并标记为已解决', run: () => conflictCall('conflict_mark', { action: 'rm' }) })
    if (c.exists) out.push({ label: '保留文件', cls: 'primary', title: '保留工作区里的这个文件（' + (c.code === 'DU' ? '传入分支修改后的版本' : '当前分支修改后的版本') + '）并标记为已解决', run: () => conflictCall('conflict_mark', {}) })
  }
  if (c.exists && !c.binary && !c.blocks && !deleted.value) {
    out.push({ label: '标记为已解决', cls: 'primary', title: '暂存这个文件（git add）', run: () => conflictCall('conflict_mark', {}) })
  }
  if (c.exists && !c.binary && (c.code === 'UU' || c.code === 'AA')) {
    out.push({ label: '重置冲突', title: '撤销这个文件里的所有选择，恢复冲突标记（git checkout -m）', run: () => conflictCall('conflict_reset', {}) })
  }
  return out
})
// One side deleted the file: only the other side has a version to take.
const deleted = computed(() => ['DU', 'UD', 'DD'].includes(v.value.code) || !v.value.exists)
const KIND: Record<string, string> = { UU: '双方都修改了', AA: '双方都新增了', DU: '当前分支删除了，传入分支修改了', UD: '当前分支修改了，传入分支删除了',
  AU: '当前分支新增，传入分支有冲突', UA: '传入分支新增，当前分支有冲突', DD: '双方都删除了' }

// Rows with highlighted code. Each side of a block starts from the state before it; the text
// after the block continues from "ours".
interface Row { n: number | ''; html?: string; text?: string; cls: string; block?: number }
const rows = computed(() => {
  const P = painter(v.value.path, 0)
  let st: HlState | null = P.start()
  const out: Row[] = []
  const line = (n: number | '', text: string, cls: string, state?: HlState | null) =>
    out.push(state === undefined ? { n, text, cls } : { n, html: P.line(text, state), cls })
  for (const seg of v.value.segments) {
    if (seg.type === 'text') { seg.lines.forEach((t, k) => line(seg.line + k, t, '', st)); continue }
    out.push({ n: '', cls: 'cf-head', block: seg.index })
    let n = seg.line
    line(n++, '<<<<<<< ' + seg.oursLabel + '  （当前更改）', 'cf-mark cf-ours-mark')
    const ours = st && structuredClone(st), base = st && structuredClone(st), theirs = st && structuredClone(st)
    seg.ours.forEach(t => line(n++, t, 'cf-ours', ours))
    if (seg.base) {
      line(n++, '||||||| ' + seg.baseLabel + '  （共同祖先）', 'cf-mark cf-base-mark')
      seg.base.forEach(t => line(n++, t, 'cf-base', base))
    }
    line(n++, '=======', 'cf-mark')
    seg.theirs.forEach(t => line(n++, t, 'cf-theirs', theirs))
    st = ours
    line(n++, '>>>>>>> ' + seg.theirsLabel + '  （传入的更改）', 'cf-mark cf-theirs-mark')
  }
  return out
})
const resolve = (choice: string, index: number) => conflictCall('conflict_resolve', { choice, index, sha: v.value.sha })
</script>

<template>
  <div class="cf">
    <div class="cf-bar">
      <button v-for="c in choices" :key="c.label" class="mini" :class="c.cls" :data-tooltip="c.title" :aria-label="c.title"
              :disabled="app.busy" @click.stop="c.run()">{{ c.label }}</button>
    </div>
    <div v-if="!v.exists" class="placeholder">工作区里没有这个文件（{{ KIND[v.code] || v.code }}）。选择删除，或在上方用某一边的版本。</div>
    <div v-else-if="v.binary" class="placeholder">二进制文件，无法逐处合并。请整个文件选用一边。</div>
    <template v-else>
      <div v-if="deleted" class="cf-done cf-warn">{{ v.code === 'DU'
        ? '当前分支删除了这个文件，传入分支修改了它。下面是传入分支修改后的内容：选择「保留文件」或「删除文件」。'
        : '传入分支删除了这个文件，当前分支修改了它。下面是当前分支的内容：选择「保留文件」或「删除文件」。' }}</div>
      <div v-else-if="!v.blocks" class="cf-done">这个文件的冲突都已选择。检查无误后点「标记为已解决」，或在编辑器里继续修改后再标记。</div>
      <table class="diff cf-table">
        <colgroup><col style="width:40px"><col></colgroup>
        <tr v-for="(r, i) in rows" :key="i" :class="r.cls">
          <td v-if="r.block !== undefined" colspan="2">
            <button class="cf-act" data-tooltip="这一处保留当前分支的内容" aria-label="这一处保留当前分支的内容" :disabled="app.busy" @click.stop="resolve('current', r.block)">采用当前更改</button><span class="cf-sep">|</span>
            <button class="cf-act" data-tooltip="这一处保留传入分支的内容" aria-label="这一处保留传入分支的内容" :disabled="app.busy" @click.stop="resolve('incoming', r.block)">采用传入的更改</button><span class="cf-sep">|</span>
            <button class="cf-act" data-tooltip="这一处先放当前、再放传入的内容" aria-label="这一处先放当前、再放传入的内容" :disabled="app.busy" @click.stop="resolve('both', r.block)">保留双方更改</button>
            <span class="cf-no">第 {{ r.block + 1 }} / {{ v.blocks }} 处</span>
          </td>
          <template v-else>
            <td class="n">{{ r.n }}</td>
            <td v-if="r.html !== undefined" class="code" v-html="r.html"></td>
            <td v-else class="code">{{ r.text }}</td>
          </template>
        </tr>
      </table>
    </template>
  </div>
</template>
