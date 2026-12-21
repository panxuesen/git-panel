/* Per-repository branch pickers: 切换分支 / 拉取自.
   Both open the shared dropdown anchored on the clicked button and list that repository's
   local and remote branches (read with status, then refreshed with fetch_all). 切换分支 checks
   the chosen branch out; 拉取自 merges it into the repository's current branch. The commit
   panel's 拉取自 button opens the same picker for the selected repository. */
import { reactive } from 'vue'
import { addBranchButton, branchActions, branchItems, mergeItems, repoPickerAction, updateRepo } from '../actions'
import { app, call } from '../store'
import type { Repo, Snapshot } from '../lib/types'
import { closeDropdown, dd, ddIsOpen, openDropdown, setDropdownStatus, type DdConfig } from './dropdown'

export const PICKERS = {
  switch: { label: '切换分支', title: '切换分支：在本地分支和远端分支之间切换（远端分支会检出为本地跟踪分支）',
    search: '搜索本地或远端分支' },
  pull: { label: '拉取自', title: '拉取自：选一个本地或远端分支合并到这个仓库的当前分支。能快进就快进，否则生成合并提交；发生冲突时可以逐处解决冲突',
    search: '搜索要合并到当前分支的本地或远端分支' },
}
type Mode = keyof typeof PICKERS

export const picker = reactive({ repo: '', mode: 'switch' as Mode, where: 'row', snap: null as Snapshot | null, token: 0 })

// `where` tells a repository row's button ('row') apart from the commit panel's 拉取自 ('main').
export const pickerOpen = (path: string, mode: Mode, where = 'row') =>
  ddIsOpen('repo-picker') && picker.repo === path && picker.mode === mode && picker.where === where

const config: DdConfig = {
  id: 'repo-picker', searchable: true, minWidth: 340, maxHeight: 460,
  get title() { return PICKERS[picker.mode].label },
  get searchPlaceholder() { return PICKERS[picker.mode].search },
  items: () => !picker.snap ? [] : picker.mode === 'switch' ? branchItems(picker.snap) : mergeItems(picker.snap),
  value: () => (picker.mode === 'switch' ? picker.snap?.branch || '' : ''),
  empty: () => !picker.snap ? '正在读取分支…' : picker.mode === 'pull' && !picker.snap.branch ? '请先检出一个分支'
    : picker.mode === 'pull' ? '没有其他分支可合并' : '没有分支',
  footer: () => {
    const s = picker.snap
    if (!s) return ['正在读取…']
    const parts: ReturnType<NonNullable<DdConfig['footer']>> = ['本地 ' + s.branches.length + ' · 远端 ' + s.remoteBranches.length]
    if (picker.mode === 'switch') parts.push(addBranchButton(s))
    if (picker.mode === 'pull' && s.branch) parts.push('合并到 ' + s.branch)
    return parts
  },
  rowActions: item => picker.mode === 'switch' ? branchActions(picker.snap, item) : [],
  onSelect: item => { if (picker.snap) repoPickerAction(picker.snap, picker.mode, item) },
}

export async function openRepoPicker(r: Repo, mode: Mode, button: HTMLElement, where = 'row') {
  if (pickerOpen(r.path, mode, where)) { closeDropdown(); return }
  closeDropdown()
  const token = ++picker.token
  Object.assign(picker, { repo: r.path, mode, where, snap: null })
  openDropdown(config, button)
  setDropdownStatus('正在读取分支…')
  const live = () => picker.token === token && pickerOpen(r.path, mode, where)
  try {
    const snap: Snapshot = await call('status', { repo: r.path })
    if (!live()) return
    picker.snap = snap
    if (!snap.remotes.length) { setDropdownStatus(''); return }
    setDropdownStatus('正在检查全部远端的最新分支…')
    const fresh: Snapshot = await call('fetch_all', { repo: r.path })
    if (!app.repoTasks.has(r.path)) updateRepo(fresh)
    if (!live()) return
    picker.snap = fresh
    setDropdownStatus('')
  } catch (e) {
    if (live()) setDropdownStatus('读取失败：' + (e as Error).message, true)
  }
}

export const pickerAnchor = () => dd.anchor
