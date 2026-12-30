/* Right-click menu shared by the repository tree and repository rows. */
import { reactive } from 'vue'
import { closeDropdown } from './dropdown'
import { hideTip } from './tip'
import { notice } from '../store'

export interface ContextMenuItem {
  label: string
  title?: string
  disabled?: boolean
  danger?: boolean
  divider?: boolean
  onClick?: () => void
}

export const contextMenu = reactive({
  open: false,
  x: 0,
  y: 0,
  seq: 0,
  items: [] as ContextMenuItem[],
})

export function openContextMenu(event: MouseEvent, items: ContextMenuItem[]) {
  event.preventDefault()
  event.stopPropagation()
  closeDropdown()
  hideTip()
  contextMenu.items = items
  contextMenu.x = event.clientX
  contextMenu.y = event.clientY
  contextMenu.seq++
  contextMenu.open = true
}

export function closeContextMenu() {
  contextMenu.open = false
  contextMenu.items = []
}

export async function copyMenuText(text: string) {
  try { await navigator.clipboard.writeText(text); return true }
  catch (_) { notice('无法复制到剪贴板，请使用复制快捷键'); return false }
}

export async function readMenuText() {
  try { return await navigator.clipboard.readText() }
  catch (_) { notice('无法读取剪贴板，请使用粘贴快捷键'); return null }
}

// Browser text editing is retained, while the context menu uses the workbench's controls.
export function openTextContextMenu(event: MouseEvent, field: HTMLInputElement | HTMLTextAreaElement) {
  const start = field.selectionStart ?? 0, end = field.selectionEnd ?? start
  const original = field.value
  const selected = original.slice(start, end)
  const password = field instanceof HTMLInputElement && field.type === 'password'
  const editable = !field.readOnly && !field.disabled
  function replace(text: string) {
    if (!field.isConnected || field.value !== original) return
    field.focus()
    field.setRangeText(text, start, end, 'end')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const items: ContextMenuItem[] = []
  if (!password) {
    items.push({ label: '剪切', disabled: !editable || !selected, onClick: async () => { if (await copyMenuText(selected)) replace('') } })
    items.push({ label: '复制', disabled: !selected, onClick: () => { void copyMenuText(selected) } })
  }
  items.push({ label: '粘贴', disabled: !editable, onClick: async () => { const text = await readMenuText(); if (text !== null) replace(text) } })
  items.push({ label: '全选', onClick: () => { field.focus(); field.select() } })
  openContextMenu(event, items)
}
