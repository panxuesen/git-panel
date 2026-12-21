/* Custom dropdown.
   Each dropdown is a button plus a config. Opening it shows one shared popover with
   optional search, grouped options, keyboard navigation and an optional footer. Items,
   value and footer are functions, so the open list follows the page state. */
import { markRaw, reactive } from 'vue'
import type { Badge } from '../lib/format'
import { hideTip } from './tip'

export interface DdItem {
  value: string; label: string; group?: string; search?: string; sub?: string
  badges?: Badge[]; disabled?: boolean; title?: string
}
export interface DdButton { label: string; onClick: () => void; disabled?: boolean; cls?: string; title?: string }
export interface DdConfig {
  id: string
  key?: string                       // which instance (e.g. the repository a row picker is for)
  items: () => DdItem[]
  value: () => string
  title?: string
  searchable?: boolean
  searchPlaceholder?: string
  minWidth?: number
  maxHeight?: number
  empty?: () => string
  footer?: () => (string | DdButton)[]
  rowAction?: (item: DdItem) => DdButton | null
  rowActions?: (item: DdItem) => DdButton[]
  onSelect: (item: DdItem) => void
  onOpen?: () => void
  reselect?: boolean                 // call onSelect even for the current value
}

export const dd = reactive({
  config: null as DdConfig | null,
  anchor: null as HTMLElement | null,
  status: '',
  statusErr: false,
  seq: 0,                            // bumps on every open, so the popover resets its search
})

export const ddIsOpen = (id: string, key?: string) =>
  dd.config?.id === id && (key === undefined || dd.config.key === key)

export function openDropdown(config: DdConfig, anchor: HTMLElement) {
  if ((anchor as HTMLButtonElement).disabled) return
  hideTip()
  dd.config = markRaw(config)
  dd.anchor = markRaw(anchor)
  dd.status = ''
  dd.statusErr = false
  dd.seq++
  config.onOpen?.()
}

export function toggleDropdown(config: DdConfig, anchor: HTMLElement) {
  if (ddIsOpen(config.id, config.key)) closeDropdown()
  else openDropdown(config, anchor)
}

export function closeDropdown() {
  dd.config = null
  dd.anchor = null
}

export function setDropdownStatus(text: string, error = false) {
  dd.status = text
  dd.statusErr = error
}

// A re-rendered anchor (e.g. a row button moved into the ⋯ menu) keeps the popover in place.
export function moveDropdownAnchor(anchor: HTMLElement) {
  dd.anchor = markRaw(anchor)
}
