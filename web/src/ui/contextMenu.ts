/* Right-click menu shared by the repository tree and repository rows. */
import { reactive } from 'vue'
import { closeDropdown } from './dropdown'
import { hideTip } from './tip'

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
