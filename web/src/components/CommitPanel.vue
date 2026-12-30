<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  addBranchButton, autoPush, branchActions, branchItems, commit, deleteRemote, editIdentity, editRemote, execRepoAction, fetchAllRemotes, fetchRemote, forcePush,
  generateMessage, pull, pushOne, pushToRemote, REPO_ACTIONS, stash, stashPop, switchBranch,
} from '../actions'
import { baseName, isConflict } from '../lib/format'
import { app, notice } from '../store'
import { ddIsOpen, toggleDropdown, type DdConfig } from '../ui/dropdown'
import { usePanel } from '../ui/panel'
import { openRepoPicker, pickerOpen } from '../ui/repoPicker'

const { open, toggle } = usePanel('commit', false)
const s = computed(() => app.state)
const busy = computed(() => app.busy)
const running = (id: string) => app.tasks.has(id)

/* ---------- branch bar ---------- */
const viewing = computed(() => (!s.value?.branch && s.value?.head ? '查看 ' + s.value.head.slice(0, 7) + '（旧版本）' : '（分离的 HEAD）'))
const back = computed(() => (!s.value?.branch && s.value?.detachedFrom) || null)

const fetchedFor = { path: '' }
const branchDd: DdConfig = {
  id: 'branch-select', title: '切换分支', searchable: true, minWidth: 340, maxHeight: 460,
  searchPlaceholder: '搜索本地或远端分支', empty: () => '没有分支',
  items: () => (app.state ? branchItems(app.state) : []),
  value: () => app.state?.branch || '',
  onSelect: item => switchBranch(item.value),
  rowActions: item => branchActions(s.value, item),
  // Fetch once per repository each time the list is opened after a refresh.
  onOpen: () => {
    if (!app.state?.remotes.length || fetchedFor.path === app.state.path) return
    fetchedFor.path = app.state.path
    fetchAllRemotes('branch-select')
  },
  footer: () => {
    const state = app.state
    if (!state) return []
    const parts: ReturnType<NonNullable<DdConfig['footer']>> = [
      '本地 ' + state.branches.length + ' · 远端 ' + state.remoteBranches.length,
      addBranchButton(state),
    ]
    if (state.remotes.length) parts.push({
      label: app.fetchingAll ? '拉取中…' : '重新拉取远端分支', disabled: app.fetchingAll,
      onClick: () => fetchAllRemotes('branch-select'),
    })
    return parts
  },
}
const remoteDd: DdConfig = {
  id: 'remote', title: '远端', minWidth: 360, empty: () => '没有远端',
  items: () => (app.state?.remotes || []).map(r => ({ value: r, label: r, sub: r === app.state!.remote ? '当前分支跟踪的远端' : '' })),
  value: () => app.remote,
  onSelect: item => { app.remote = item.value },
  // Per-remote push.
  rowActions: item => {
    const pushing = app.tasks.has('remote:' + item.value)
    return [{
      label: '推送',
      cls: pushing ? 'loading' : '',
      title: '将当前分支推送到 ' + item.value + '/' + (s.value?.pushBranch || s.value?.branch || ''),
      disabled: [...app.tasks.keys()].some(k => k.startsWith('remote:')) || !app.state?.branch || app.tasks.has('push'),
      onClick: () => pushToRemote(item.value),
    }, { label: '编辑', title: '编辑远端名称和地址', disabled: busy.value, onClick: () => editRemote(item.value) },
       { label: '删除', cls: 'g-reset', title: '删除远端配置', disabled: busy.value, onClick: () => deleteRemote(item.value) }]
  },
  footer: () => {
    const parts = [{ label: app.state?.remotes.length ? '添加远端' : '设置远端地址', onClick: () => editRemote() }]
    return parts
  },
}

/* ---------- identity ---------- */
const IDENTITY_SCOPE: Record<string, string> = { local: '仅此仓库', global: '全局', system: '系统', worktree: '工作树' }
const identity = computed(() => s.value?.identity)
const identityUnset = computed(() => !identity.value?.name || !identity.value?.email)
const identityTitle = computed(() => {
  const id = identity.value
  if (!id) return ''
  const from = (f: 'name' | 'email') => (id[f] ? id[f] + '（' + (IDENTITY_SCOPE[id[(f + 'Scope') as 'nameScope']] || id[(f + 'Scope') as 'nameScope']) + '）' : '未设置')
  return '提交人名：' + from('name') + '\n提交邮箱：' + from('email') + '\n点击修改这个仓库的提交人名和邮箱（git config --local）'
})

/* ---------- buttons ---------- */
const stashes = computed(() => s.value?.stashCount || 0)
const stashDd: DdConfig = {
  id: 'stash-pop', title: '选择要弹出的储藏', searchable: true, minWidth: 360,
  searchPlaceholder: '搜索储藏记录', empty: () => '没有储藏记录',
  value: () => '',
  items: () => (s.value?.stashes || []).map(entry => ({
    value: entry.ref + ':' + entry.hash,
    label: entry.ref + ' · ' + entry.message,
    sub: entry.date,
    title: entry.ref + ' · ' + entry.message + '\n' + entry.date,
  })),
  onSelect: item => {
    const entry = s.value?.stashes?.find(stash => stash.ref + ':' + stash.hash === item.value)
    if (entry) stashPop(entry)
  },
}

function onPush() {
  if (!running('push')) autoPush()
}
function onPushOne() {
  if (!running('push-one')) pushOne()
}
const pushTitle = computed(() => (s.value?.remotes.length
  ? '全自动推送：暂存全部改动，用 AI 生成提交信息并提交（提交信息框里已填写时直接用它），再把当前分支推送到全部远端（'
    + s.value.remotes.map(r => r + '/' + (s.value?.pushBranch || s.value?.branch)).join('、') + '）。只推一个远端，请在远端列表里点那一行的「推送」。AI 生成会将暂存区差异发送给当前 Agent 或已配置的自定义 API'
  : '没有配置远端'))
const pushOneTitle = computed(() => (!s.value?.remotes.length ? '没有配置远端'
  : '推送：只把当前分支推送到所选远端（' + (app.remote || s.value.remotes[0]) + '/' + (s.value.pushBranch || s.value.branch) + '），不提交任何改动'))

// 升级版本号 for the selected repository: the same action as on its repository row.
async function onBump() {
  const st = s.value
  if (!st || app.repoTasks.has(st.path)) return
  const { message, warn } = await execRepoAction(st, REPO_ACTIONS.find(a => a.key === 'bump')!)
  notice(message, !warn)
}

function onPullFrom(e: MouseEvent) {
  if (s.value) openRepoPicker(s.value, 'pull', e.currentTarget as HTMLElement, 'main')
}

// Collapsed panel: the notice stays but shrinks to one line; clicking it opens the panel.
const noticeMore = computed(() => (app.notice.text ? app.notice.text.split('\n').length - 1 : 0))
function onNoticeClick() { if (!open.value && !getSelection()?.toString()) toggle() }

/* ---------- message box ----------
   Starts one line tall and grows with its content, both when typing and when the page fills
   it in (AI draft) or clears it (after a commit). A hidden box measures 0, so its height is
   left alone until it shows again. */
const box = ref<HTMLTextAreaElement>()
function fit() {
  const b = box.value
  if (!b || !b.getClientRects().length) return
  b.style.height = 'auto'
  b.style.height = b.scrollHeight + 2 + 'px'
}
watch(() => app.message, () => nextTick(fit))
let shown = false
const ro = new ResizeObserver(() => { const now = !!box.value?.getClientRects().length; if (now && !shown) fit(); shown = now })
onMounted(() => { if (box.value) ro.observe(box.value); addEventListener('resize', fit); fit() })
onBeforeUnmount(() => { ro.disconnect(); removeEventListener('resize', fit) })
function onKey(e: KeyboardEvent) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit() } }
</script>

<template>
  <section class="commit-box" data-panel="commit" :data-collapsed="open ? undefined : ''">
    <div class="head branch-bar">
      <slot name="grip" />
      <button class="ptoggle b-toggle" :aria-expanded="open" data-tooltip="展开或收起提交与拉取推送" @click.stop="toggle">
        <span class="caret" aria-hidden="true">▾</span><span id="b-repo" class="b-repo" :data-tooltip="s?.path">{{ s ? baseName(s.path) : '' }}</span>
      </button>
      <button id="remote" class="dd dd-remote" aria-haspopup="listbox" :aria-expanded="ddIsOpen('remote')" aria-label="远端"
              :data-tooltip="'远端：' + (app.remote || '没有远端')" :disabled="busy || !s"
              @click.stop="toggleDropdown(remoteDd, $event.currentTarget as HTMLElement)">
        <svg class="dd-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4.5 12h7a2.5 2.5 0 0 0 .4-4.97A3.5 3.5 0 0 0 5.1 6.2 2.9 2.9 0 0 0 4.5 12Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
        <span class="dd-label">{{ app.remote || '没有远端' }}</span><span class="dd-caret" aria-hidden="true"></span>
      </button>
      <button id="branch-select" class="dd dd-branch" aria-haspopup="listbox" :aria-expanded="ddIsOpen('branch-select')" aria-label="切换分支"
              :data-tooltip="'切换分支：' + (s?.branch || (s ? viewing : ''))" :disabled="busy || !s"
              @click.stop="toggleDropdown(branchDd, $event.currentTarget as HTMLElement)">
        <svg class="dd-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="4" cy="3.5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="4" cy="12.5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="6" r="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4 5v6M4 9c0-2 2-3 4-3h2.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        <span class="dd-label">{{ s ? s.branch || viewing : '' }}</span><span class="dd-caret" aria-hidden="true"></span>
      </button>
      <span id="b-up" class="b-up">{{ s?.upstream ? '→ ' + s.upstream : s?.branch ? '无跟踪分支' : '' }}</span>
      <span id="b-count" class="b-count">{{ s?.upstream ? s.behind + '↓ ' + s.ahead + '↑' : '' }}</span>
      <button v-if="back" id="back-branch" class="mini" :disabled="busy"
              :data-tooltip="'检出分支 ' + back.name + '（最新提交 ' + back.hash.slice(0, 7) + '），结束查看旧版本'"
              @click="switchBranch(back.name)">回到 {{ back.name }}</button>
    </div>
    <div class="commit-meta">
      <div id="staged-summary">{{ s ? (s.staged ? s.staged.trim().split('\n').at(-1)!.trim() : '暂存区为空') : '' }}</div>
      <button v-if="identity" id="identity" class="mini identity" :class="{ unset: identityUnset }" :data-tooltip="identityTitle"
              :disabled="busy" @click="editIdentity">{{ identityUnset ? '未设置提交人' : '提交人：' + identity.name + ' <' + identity.email + '>' }}</button>
    </div>
    <div class="msg-box">
      <textarea id="message" ref="box" v-model="app.message" rows="1" placeholder="提交信息（⌘Enter 提交）" :disabled="busy" @keydown="onKey"></textarea>
      <div class="msg-tools">
        <button id="generate" class="msg-act" :class="{ loading: app.generatingMessage }" :aria-busy="app.generatingMessage" :aria-label="app.generatingMessage ? '正在生成提交信息' : 'AI 生成提交信息'" :disabled="busy || !s || !s.staged"
                :data-tooltip="app.generatingMessage ? '正在生成提交信息…' : s && !s.staged ? '暂存区为空，无法生成提交信息' : 'AI 生成提交信息（会将暂存区差异发送给当前 Agent 或已配置的自定义 API）'" @click="generateMessage">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.5 9.3 5.2 13 6.5 9.3 7.8 8 11.5 6.7 7.8 3 6.5 6.7 5.2Z" fill="currentColor"/><path d="M12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6Z" fill="currentColor"/></svg>
        </button>
        <button id="commit" class="msg-act" aria-label="提交暂存区" :disabled="busy || !s || !s.staged || !s.tree"
                :data-tooltip="s && !s.staged ? '暂存区为空，无法提交' : '提交暂存区（⌘Enter）'" @click="commit">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button id="push-one" class="msg-act" aria-label="推送" :class="{ loading: running('push-one') }"
                :disabled="busy || running('push-one') || !s?.branch || !s?.remotes.length"
                :data-tooltip="pushOneTitle" @click="onPushOne">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 13V3.5M4 7.5l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
    </div>
    <div class="sync">
      <button id="fetch" :class="{ loading: running('fetch') }" :disabled="busy || running('fetch') || !s?.remotes.length"
              data-tooltip="检查更新（git fetch）：从所选远端下载最新的提交和分支信息，只更新远端分支记录（如 origin/master），不改本地分支和工作区" @click="fetchRemote">检查更新</button>
      <button id="pull" :class="{ loading: running('pull') }" :disabled="busy || running('pull') || !s?.upstream"
              data-tooltip="拉取：检查所选远端的更新，并同步当前分支；分叉时自动合并，冲突时进入冲突处理" @click="pull">拉取</button>
      <button id="push" :class="{ loading: running('push') }"
              :disabled="busy || running('push') || !s?.branch || !s?.remotes.length" :data-tooltip="pushTitle"
              @click="onPush">全自动推送</button>
      <button id="force-push" class="g-reset" :class="{ loading: running('force-push') }"
              :disabled="busy || running('force-push') || !s?.branch || !s?.head || !s?.remotes.includes(app.remote)"
              :data-tooltip="'强推（git push --force）：覆盖 ' + app.remote + '/' + (s?.pushBranch || s?.branch || '') + ' 的提交历史'"
              @click="forcePush">强推</button>
      <button id="pull-from" class="repo-pick" aria-haspopup="listbox" :aria-expanded="!!s && pickerOpen(s.path, 'pull', 'main')"
              :class="{ loading: !!s && app.repoTasks.get(s.path) === 'pull' }"
              :disabled="busy || !s?.branch || (!!s && app.repoTasks.get(s.path) === 'pull')"
              data-tooltip="拉取自：选一个本地或远端分支合并到当前分支。能快进就快进，否则生成合并提交；发生冲突时可以逐处解决冲突"
              @click.stop="onPullFrom">拉取自<span class="dd-caret" aria-hidden="true"></span></button>
      <button id="bump" :class="{ loading: !!s && app.repoTasks.get(s.path) === 'bump' }"
              :disabled="busy || !s || app.repoTasks.has(s.path)"
              data-tooltip="升级版本号：检查远端更新后，读取最近更新的 10 个分支里根目录或 desktop/package.json 的 version，取最大的版本把最后一位加 1，并同步对应 lockfile（不提交）"
              @click="onBump">升级版本号</button>
      <button id="stash" :disabled="busy || !s?.files.length || s.files.some(isConflict)"
              data-tooltip="储藏：把工作区和暂存区的全部改动（包括未跟踪的新文件）存起来，工作区恢复干净" @click="stash">储藏</button>
      <button id="stash-pop" class="repo-pick" :disabled="busy || !stashes"
              aria-haspopup="listbox" :aria-expanded="ddIsOpen('stash-pop')"
              :data-tooltip="stashes ? '选择一条储藏记录，执行 git stash pop；恢复冲突时保留该记录' : '弹出：没有储藏'"
              @click="toggleDropdown(stashDd, $event.currentTarget as HTMLElement)">
        {{ stashes ? '弹出 ' + stashes : '弹出' }}<span class="dd-caret" aria-hidden="true"></span>
      </button>
    </div>
    <div id="notice" role="status" aria-live="polite" :class="{ ok: app.notice.ok }"
         :data-more="noticeMore || undefined" @click="onNoticeClick">{{ app.notice.text }}</div>
  </section>
</template>
