<script setup lang="ts">
import { computed } from 'vue'
import { discard, markResolved, mergeAbort, mergeCommit, mutate, openConflict, openWorkingFile } from '../actions'
import { hasStaged, hasUnstaged, isConflict, letter } from '../lib/format'
import type { FileEntry } from '../lib/types'
import { app, saveCollapsed } from '../store'
import { armOrFire, isArmed } from '../ui/armed'
import { usePanel } from '../ui/panel'
import FilePath from './FilePath.vue'

const { open, toggle } = usePanel('changes')
const s = computed(() => app.state)
const conflicts = computed(() => s.value?.files.filter(isConflict) || [])
const staged = computed(() => s.value?.files.filter(hasStaged) || [])
const unstaged = computed(() => s.value?.files.filter(hasUnstaged) || [])
// With nothing staged and no conflicts the list holds only unstaged files, so the panel
// title "更改" already names it: skip the sub-header and put 全部暂存 in the title row.
const alone = computed(() => !staged.value.length && !conflicts.value.length)

type Kind = 'conflict' | 'staged' | 'unstaged'
const groups = computed(() => {
  const out: { id: Kind; title: string; files: FileEntry[] }[] = []
  if (conflicts.value.length) out.push({ id: 'conflict', title: '合并冲突', files: conflicts.value })
  if (staged.value.length) out.push({ id: 'staged', title: '暂存的更改', files: staged.value })
  if (!alone.value && unstaged.value.length) out.push({ id: 'unstaged', title: '更改', files: unstaged.value })
  return out
})

function toggleGroup(id: string) {
  app.collapsed.has(id) ? app.collapsed.delete(id) : app.collapsed.add(id)
  saveCollapsed()
}

function openFile(f: FileEntry, kind: Kind) {
  if (kind === 'conflict') openConflict(f.path)
  else openWorkingFile(f.path, kind, f.code)
}

/* 放弃更改 (−): the first click arms the button ("放弃？"), a second click within 6s discards.
   Tracked files are restored from the index; untracked files are moved to the Trash. */
const discardKey = (files: FileEntry[]) => 'discard:' + app.repo + ':' + files.map(f => f.path).join('\0')
function onDiscard(files: FileEntry[]) {
  if (!armOrFire(discardKey(files))) return
  discard(files.map(f => f.path), files.filter(f => f.code === '??').length)
}
const discardTitle = (f: FileEntry) => '放弃更改 ' + f.path + (f.code === '??' ? '（未跟踪文件会移到废纸篓）' : '（恢复到暂存区或上次提交的内容）')

/* ---------- merge in progress ---------- */
const left = computed(() => conflicts.value.length)
function onAbort() { if (armOrFire('abort:' + app.repo)) mergeAbort() }
</script>

<template>
  <section class="changes" data-panel="changes" :data-collapsed="open ? undefined : ''">
    <div class="head">
      <button class="ptoggle" :aria-expanded="open" @click.stop="toggle"><span class="caret" aria-hidden="true">▾</span>更改</button>
      <span id="file-count" class="count">{{ s?.files.length || '' }}</span>
      <span id="changes-tools" class="push row-actions" style="opacity:1">
        <template v-if="s && alone && unstaged.length">
          <button class="icon discard" :class="{ armed: isArmed(discardKey(unstaged)) }" :disabled="app.busy"
                  :title="isArmed(discardKey(unstaged)) ? '再点一次确认放弃，6 秒后自动取消' : '全部放弃更改（未跟踪文件会移到废纸篓）'"
                  aria-label="全部放弃更改" @click.stop="onDiscard(unstaged)">{{ isArmed(discardKey(unstaged)) ? `放弃 ${unstaged.length} 个？` : '−' }}</button>
          <button class="icon" title="全部暂存" aria-label="全部暂存" :disabled="app.busy" @click.stop="mutate('stage', unstaged.map(f => f.path))">+</button>
        </template>
      </span>
    </div>
    <div v-if="s?.merging" id="merge-bar">
      <span class="mb-text"><b>合并中</b> {{ s.merging.message || '合并 ' + s.merging.head }}</span>
      <span class="mb-status" :class="{ ok: !left }">{{ left ? `还有 ${left} 个冲突文件` : '冲突已全部解决' }}</span>
      <span class="spacer"></span>
      <button class="mini" :class="{ armed: isArmed('abort:' + app.repo) }" :disabled="app.busy"
              title="放弃这次合并（git merge --abort），工作区和分支回到合并前" @click.stop="onAbort">{{ isArmed('abort:' + app.repo) ? '确认放弃？' : '放弃合并' }}</button>
      <button class="mini primary" :disabled="app.busy || !!left" :title="left ? '先解决所有冲突文件' : '提交合并结果（生成合并提交）'"
              @click.stop="mergeCommit">完成合并</button>
    </div>
    <div id="files" class="scroll">
      <template v-if="s">
        <p v-if="s.truncated" class="empty">改动文件过多，只显示前 3000 个。</p>
        <template v-for="g in groups" :key="g.id">
          <div class="group" role="button" tabindex="0" :aria-expanded="!app.collapsed.has(g.id)"
               @click="toggleGroup(g.id)" @keydown.enter.space.prevent="toggleGroup(g.id)">
            <span class="caret">▾</span>{{ g.title }}<span class="count">{{ g.files.length }}</span>
            <span class="push row-actions" style="opacity:1">
              <button v-if="g.id === 'staged'" class="icon" title="全部取消暂存" aria-label="全部取消暂存" :disabled="app.busy"
                      @click.stop="mutate('unstage', g.files.map(f => f.path))">−</button>
              <template v-if="g.id === 'unstaged'">
                <button class="icon discard" :class="{ armed: isArmed(discardKey(g.files)) }" :disabled="app.busy"
                        :title="isArmed(discardKey(g.files)) ? '再点一次确认放弃，6 秒后自动取消' : '全部放弃更改（未跟踪文件会移到废纸篓）'"
                        aria-label="全部放弃更改" @click.stop="onDiscard(g.files)">{{ isArmed(discardKey(g.files)) ? `放弃 ${g.files.length} 个？` : '−' }}</button>
                <button class="icon" title="全部暂存" aria-label="全部暂存" :disabled="app.busy" @click.stop="mutate('stage', g.files.map(f => f.path))">+</button>
              </template>
            </span>
          </div>
          <template v-if="!app.collapsed.has(g.id)">
            <div v-for="f in g.files" :key="g.id + f.path" class="file" :class="{ active: app.activeKey === g.id + ':' + f.path }"
                 tabindex="0" @click="openFile(f, g.id)" @keydown.enter="openFile(f, g.id)">
              <span class="tag" :class="letter(f, g.id === 'staged')">{{ letter(f, g.id === 'staged') }}</span>
              <FilePath :path="f.path" :old="f.old" />
              <span class="row-actions">
                <button v-if="g.id === 'staged'" class="icon" :title="'取消暂存 ' + f.path" :aria-label="'取消暂存 ' + f.path"
                        :disabled="app.busy" @click.stop="mutate('unstage', [f.path])">−</button>
                <template v-if="g.id === 'unstaged'">
                  <button class="icon discard" :class="{ armed: isArmed(discardKey([f])) }" :disabled="app.busy"
                          :title="isArmed(discardKey([f])) ? '再点一次确认放弃，6 秒后自动取消' : discardTitle(f)" :aria-label="discardTitle(f)"
                          @click.stop="onDiscard([f])">{{ isArmed(discardKey([f])) ? '放弃？' : '−' }}</button>
                  <button class="icon" :title="'暂存 ' + f.path" :aria-label="'暂存 ' + f.path" :disabled="app.busy"
                          @click.stop="mutate('stage', [f.path])">+</button>
                </template>
                <button v-if="g.id === 'conflict'" class="icon" title="标记为已解决（暂存这个文件）。文件里还有冲突块时会拒绝"
                        aria-label="标记为已解决" :disabled="app.busy" @click.stop="markResolved(f.path)">✓</button>
              </span>
            </div>
          </template>
        </template>
        <template v-if="alone">
          <div v-for="f in unstaged" :key="'u' + f.path" class="file" :class="{ active: app.activeKey === 'unstaged:' + f.path }"
               tabindex="0" @click="openFile(f, 'unstaged')" @keydown.enter="openFile(f, 'unstaged')">
            <span class="tag" :class="letter(f, false)">{{ letter(f, false) }}</span>
            <FilePath :path="f.path" :old="f.old" />
            <span class="row-actions">
              <button class="icon discard" :class="{ armed: isArmed(discardKey([f])) }" :disabled="app.busy"
                      :title="isArmed(discardKey([f])) ? '再点一次确认放弃，6 秒后自动取消' : discardTitle(f)" :aria-label="discardTitle(f)"
                      @click.stop="onDiscard([f])">{{ isArmed(discardKey([f])) ? '放弃？' : '−' }}</button>
              <button class="icon" :title="'暂存 ' + f.path" :aria-label="'暂存 ' + f.path" :disabled="app.busy"
                      @click.stop="mutate('stage', [f.path])">+</button>
            </span>
          </div>
          <p v-if="!unstaged.length" class="empty">工作区没有改动</p>
        </template>
      </template>
    </div>
  </section>
</template>
