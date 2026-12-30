<script setup lang="ts">
import UiSelect from './UiSelect.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { app, call } from '../store'
import { baseName } from '../lib/format'
import { TerminalLinkProvider } from '../lib/terminalLinks'
import { CommandTracker, forgetCommand, recentOptions, rememberCommand } from '../lib/recentCommands'
import { prefs, readJson } from '../lib/storage'
import { ask } from '../ui/ask'
import { usePanel } from '../ui/panel'
import { owner, terminalRequest } from '../ui/terminal'
import { copyMenuText, openContextMenu, readMenuText } from '../ui/contextMenu'

type Snapshot = { id: string; repo: string; cwd: string; rows: number; cols: number; text: string; offset: number; reset: boolean; exited: boolean; code: number | null }
type Session = Omit<Snapshot, 'text' | 'reset'>
type Command = { name: string; command: string }
const { open, toggle } = usePanel('terminal', false)
const sessions = reactive<Session[]>([])
const activeId = ref(prefs.getItem('gp-terminal-active') || '')
const maximized = ref(false)
const active = computed(() => sessions.find(s => s.id === activeId.value))
function tabLabel(s: Session) {
  const peers = sessions.filter(item => item.repo === s.repo)
  const directory = s.cwd === s.repo ? '' : '/' + baseName(s.cwd)
  return baseName(s.repo) + directory + (peers.length > 1 ? ' ' + (peers.indexOf(s) + 1) : '')
}
const currentRepo = computed(() => app.repo || app.repos[0]?.path || '')
const live = computed(() => sessions.filter(s => !s.exited).length)
const error = ref('')
const spawning = ref(false)
const host = ref<HTMLElement>()
const viewports = new Map<string, HTMLElement>()
const views = new Map<string, { terminal: Terminal; fit: FitAddon; input: Promise<unknown> }>()
const commands = reactive(readJson<Record<string, Command[]>>('gp-terminal-commands', {}))
const recent = reactive<Record<string, string[]>>(readJson('gp-terminal-recent', {}))
const trackers = new Map<string, CommandTracker>()
const commandRepo = computed(() => active.value?.repo || currentRepo.value)
const savedCommands = computed(() => commands[commandRepo.value] || [])
const recentCommands = computed(() => recent[commandRepo.value] || [])
const recentChoices = computed(() => recentOptions(savedCommands.value, recentCommands.value))
const commandIndex = ref('')
watch(commandRepo, () => { commandIndex.value = '' })
watch(recentCommands, () => { if (commandIndex.value.startsWith('r:')) commandIndex.value = '' })
function selectedCommand() {
  const [kind, raw] = commandIndex.value.split(':')
  const index = Number(raw)
  if (kind === 's') {
    const item = savedCommands.value[index]
    return item ? { kind: 's' as const, index, name: item.name, command: item.command } : null
  }
  if (kind === 'r') {
    const command = recentCommands.value[index]
    return command ? { kind: 'r' as const, index, command } : null
  }
  return null
}
const selectedKind = computed(() => selectedCommand()?.kind || '')
function remember(repo: string, command: string) {
  if (rememberCommand(recent, repo, command)) prefs.setItem('gp-terminal-recent', JSON.stringify(recent))
}
let pollTimer = 0, stopped = false, revision = 0, resizeTimer = 0
let observer: ResizeObserver | undefined
const api = <T = any>(op: string, args: Record<string, unknown> = {}) => call<T>(op, { owner, ...args })

function maximize() {
  if (!open.value) toggle()
  maximized.value = !maximized.value
  nextTick(scheduleFit)
}
function restoreOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && maximized.value && !event.defaultPrevented
      && !(event.target instanceof Element && event.target.closest('.xterm'))) maximized.value = false
}
function newTerminal() {
  if (!open.value) toggle()
  void create()
}
function select(id: string) {
  activeId.value = id
  nextTick(() => { fitActive(); views.get(id)?.terminal.focus() })
}
function queueInput(id: string, text: string) {
  const view = views.get(id)
  if (!view) return
  for (const part of text.match(/[\s\S]{1,4096}/gu) || []) {
    view.input = view.input.catch(() => undefined).then(() => api('terminal_input', { id, text: part })).catch(e => { error.value = e.message })
  }
}
function terminalMenu(event: MouseEvent, session: Session) {
  const terminal = views.get(session.id)?.terminal
  if (!terminal) return
  const selected = terminal.getSelection()
  openContextMenu(event, [
    { label: '复制', disabled: !selected, onClick: () => { void copyMenuText(selected) } },
    { label: '粘贴', disabled: session.exited, onClick: async () => {
      const text = await readMenuText()
      if (text !== null && !session.exited) { terminal.paste(text); terminal.focus() }
    } },
    { label: '全选', onClick: () => { terminal.selectAll(); terminal.focus() } },
  ])
}
function makeView(s: Snapshot) {
  const terminal = new Terminal({ rows: s.rows, cols: s.cols, fontFamily: 'Menlo, Consolas, monospace', fontSize: 12,
    lineHeight: 1.15, cursorBlink: true, scrollback: 5000, allowProposedApi: false,
    theme: { background: '#0b1118', foreground: '#e8eef5', cursor: '#5eead4', selectionBackground: '#315260' } })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.registerLinkProvider(new TerminalLinkProvider(terminal))
  views.set(s.id, { terminal, fit, input: Promise.resolve() })
  const tracker = new CommandTracker()
  trackers.set(s.id, tracker)
  terminal.onData(text => {
    for (const command of tracker.feed(text)) remember(s.repo, command)
    queueInput(s.id, text)
  })
  return terminal
}
function setViewport(id: string, element: unknown) {
  if (!(element instanceof HTMLElement) || viewports.get(id) === element) return
  viewports.set(id, element)
  const view = views.get(id)
  if (view) view.terminal.open(element)
}
function receive(s: Snapshot) {
  let existing = sessions.find(item => item.id === s.id)
  let terminal = views.get(s.id)?.terminal
  if (!existing) {
    terminal = makeView(s)
    sessions.push({ id: s.id, repo: s.repo, cwd: s.cwd, offset: 0, rows: s.rows, cols: s.cols, exited: false, code: null })
    existing = sessions.at(-1)!
    if (!activeId.value) activeId.value = s.id
  }
  if (s.offset >= existing.offset || s.reset) {
    if (s.reset) terminal?.reset()
    if (s.text) terminal?.write(s.text)
    existing.offset = s.offset
  }
  existing.exited = s.exited
  existing.code = s.code
  if (terminal) terminal.options.disableStdin = s.exited
}
function remove(id: string) {
  const index = sessions.findIndex(s => s.id === id)
  if (index < 0) return
  views.get(id)?.terminal.dispose()
  views.delete(id)
  viewports.delete(id)
  trackers.delete(id)
  sessions.splice(index, 1)
  if (activeId.value === id) activeId.value = sessions[Math.max(0, index - 1)]?.id || ''
}
async function poll() {
  const version = revision
  try {
    const result = await api<Snapshot[]>('terminal_poll', { offsets: Object.fromEntries(sessions.map(s => [s.id, s.offset])) })
    if (stopped || version !== revision || spawning.value) return
    for (const s of result) receive(s)
    const ids = new Set(result.map(s => s.id))
    for (const s of [...sessions]) if (!ids.has(s.id)) remove(s.id)
    if (!sessions.some(s => s.id === activeId.value)) activeId.value = sessions[0]?.id || ''
    if (error.value === '终端连接中断，正在重连…') error.value = ''
  } catch (_) {
    if (!stopped && sessions.length) error.value = '终端连接中断，正在重连…'
  } finally {
    if (!stopped) pollTimer = window.setTimeout(poll, open.value && sessions.length ? 160 : 1500)
  }
}
async function create(repo = currentRepo.value, directory = '', command = '') {
  if (!repo || spawning.value) return
  spawning.value = true
  error.value = ''
  ++revision
  try {
    const s = await api<Snapshot>('terminal_open', { repo, directory, rows: 24, cols: 80 })
    receive(s)
    select(s.id)
    if (command) {
      remember(repo, command)
      queueInput(s.id, command + '\r')
    }
  } catch (e) { error.value = (e as Error).message }
  finally { spawning.value = false; ++revision }
}
async function closeSession(s: Session) {
  ++revision
  try { await api('terminal_close', { id: s.id }); remove(s.id) }
  catch (e) { error.value = (e as Error).message }
  finally { ++revision; nextTick(fitActive) }
}
function fitActive() {
  if (!open.value || !active.value || !host.value?.clientHeight || !host.value.clientWidth) return
  const s = active.value
  const view = views.get(s.id)
  if (!view || !viewports.get(s.id)?.clientHeight) return
  view.fit.fit()
  const { rows, cols } = view.terminal
  if (!s.exited && rows > 0 && cols > 1 && (rows !== s.rows || cols !== s.cols)) {
    s.rows = rows; s.cols = cols
    void api('terminal_resize', { id: s.id, rows, cols }).catch(e => { error.value = e.message })
  }
}
function scheduleFit() {
  clearTimeout(resizeTimer)
  resizeTimer = window.setTimeout(fitActive, 70)
}
watch(activeId, id => prefs.setItem('gp-terminal-active', id))
watch(open, visible => { if (!visible) maximized.value = false })
watch([open, activeId, maximized], () => nextTick(scheduleFit))
watch(() => terminalRequest.seq, () => {
  const { repo, directory } = terminalRequest
  const existing = !directory && sessions.find(s => s.repo === repo && s.cwd === repo && !s.exited)
  if (existing) select(existing.id)
  else void create(repo, directory)
})
async function editCommand() {
  const repo = commandRepo.value
  if (!repo) return
  const selected = selectedCommand()
  const saved = selected?.kind === 's' ? selected : null
  const result = await ask(saved ? '编辑常用命令' : '添加常用命令', '保存', [
    { label: '名称', value: saved?.name || '', placeholder: '例如 启动项目' },
    { label: '命令', value: saved?.command || selected?.command || '', placeholder: '例如 npm run dev' },
  ])
  if (!result || !result[0] || !result[1]) return
  const list = commands[repo] ||= []
  const index = saved ? saved.index : list.length
  if (saved) list.splice(index, 1, { name: result[0], command: result[1] })
  else list.push({ name: result[0], command: result[1] })
  commandIndex.value = 's:' + index
  prefs.setItem('gp-terminal-commands', JSON.stringify(commands))
}
function deleteCommand() {
  const repo = commandRepo.value
  const selected = selectedCommand()
  if (!selected) return
  if (selected.kind === 's') {
    commands[repo]?.splice(selected.index, 1)
    prefs.setItem('gp-terminal-commands', JSON.stringify(commands))
  } else if (forgetCommand(recent, repo, selected.command)) {
    prefs.setItem('gp-terminal-recent', JSON.stringify(recent))
  }
  commandIndex.value = ''
}
function runCommand() {
  const selected = selectedCommand()
  if (!selected) return
  commandIndex.value = ''
  void create(commandRepo.value, '', selected.command)
}
onMounted(() => {
  observer = new ResizeObserver(scheduleFit)
  if (host.value) observer.observe(host.value)
  window.addEventListener('keydown', restoreOnEscape)
  void poll()
})
onBeforeUnmount(() => {
  stopped = true
  clearTimeout(pollTimer); clearTimeout(resizeTimer)
  observer?.disconnect()
  window.removeEventListener('keydown', restoreOnEscape)
  for (const view of views.values()) view.terminal.dispose()
})
</script>

<template>
  <section class="terminal-panel" :class="{ 'terminal-maximized': maximized }" data-panel="terminal" :data-collapsed="open ? undefined : ''">
    <div class="head">
      <slot name="grip" />
      <button class="ptoggle" :aria-expanded="open" @click.stop="toggle"><span class="caret" aria-hidden="true">▾</span>终端</button>
      <span v-if="sessions.length" class="count" data-tooltip="活动终端会话数">{{ live }}/{{ sessions.length }}</span>
      <small v-if="!open && live" class="terminal-live">{{ live }} 个会话运行中</small>
      <button v-if="open" class="mini push" :data-tooltip="maximized ? '恢复卡片大小' : '最大化终端'" :aria-label="maximized ? '恢复卡片大小' : '最大化终端'" @click="maximize">{{ maximized ? '▣' : '□' }}</button>
      <button class="mini" :class="{ push: !open }" :disabled="!currentRepo || spawning" :data-tooltip="'在当前仓库新建终端 ' + currentRepo" @click="newTerminal">+ 新建</button>
    </div>
    <div v-show="open" class="terminal-toolbar">
      <div class="terminal-tabs" role="tablist" aria-label="终端会话">
        <div v-for="s in sessions" :key="s.id" class="terminal-tab" :class="{ active: activeId === s.id }">
          <button role="tab" :aria-selected="activeId === s.id" :data-tooltip="s.cwd" @click="select(s.id)"><span class="terminal-dot" :class="{ exited: s.exited }"></span>{{ tabLabel(s) }}</button>
          <button class="terminal-close" data-tooltip="关闭终端" aria-label="关闭终端" @click="closeSession(s)">×</button>
        </div>
      </div>
      <div v-if="commandRepo" class="terminal-commands">
        <UiSelect id="terminal-command" v-model="commandIndex" aria-label="常用命令" class="mini" searchable :min-width="260"
                  data-tooltip="在新会话中执行此仓库的最近使用或已保存命令"
                  :options="[{ value: '', label: '常用命令' },
                    ...recentChoices.map(item => ({ value: 'r:' + item.index, label: item.command, group: '最近使用' })),
                    ...savedCommands.map((c, i) => ({ value: 's:' + i, label: c.name, sub: c.command, search: c.name + ' ' + c.command, group: '已保存' }))]" />
        <button class="mini" :disabled="commandIndex === '' || spawning" @click="runCommand">运行</button>
        <button class="mini" :data-tooltip="selectedKind === 's' ? '编辑常用命令' : selectedKind === 'r' ? '保存为常用命令' : '添加常用命令'" @click="editCommand">{{ commandIndex === '' ? '+' : selectedKind === 'r' ? '保存' : '编辑' }}</button>
        <button v-if="commandIndex !== ''" class="mini" :data-tooltip="selectedKind === 'r' ? '从最近使用中移除' : '删除常用命令'" @click="deleteCommand">×</button>
      </div>
    </div>
    <div v-if="active" class="terminal-meta"><span :data-tooltip="'启动目录：' + active.cwd">{{ active.cwd }}</span><span :class="{ 'terminal-live': !active.exited }">{{ active.exited ? '已退出' + (active.code === null ? '' : ' (' + active.code + ')') : '已连接' }}</span><button class="mini" :disabled="active.exited" data-tooltip="发送 Ctrl+C" @click="queueInput(active.id, '\x03')">中断</button></div>
    <div v-if="error" class="terminal-error" role="status">{{ error }}</div>
    <div ref="host" class="terminal-host">
      <div v-for="s in sessions" v-show="activeId === s.id" :key="s.id" :ref="el => setViewport(s.id, el)" class="terminal-viewport" @contextmenu.prevent.stop="terminalMenu($event, s)" />
      <div v-if="!sessions.length" class="terminal-empty"><span>{{ spawning ? '正在打开终端…' : '在仓库中打开交互式终端' }}</span><button class="primary" :disabled="!currentRepo || spawning" @click="create()">打开终端</button></div>
    </div>
  </section>
</template>
