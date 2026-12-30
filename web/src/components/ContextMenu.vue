<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { closeContextMenu, contextMenu, copyMenuText, openContextMenu, openTextContextMenu, type ContextMenuItem } from '../ui/contextMenu'

const menu = ref<HTMLElement>()
const style = ref<Record<string, string>>({})
let previousFocus: HTMLElement | null = null

function enabledButtons() {
  return [...(menu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])]
}

async function place() {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  style.value = { left: contextMenu.x + 'px', top: contextMenu.y + 'px' }
  await nextTick()
  const el = menu.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const left = Math.max(8, Math.min(contextMenu.x, innerWidth - rect.width - 8))
  const top = Math.max(8, Math.min(contextMenu.y, innerHeight - rect.height - 8))
  style.value = { left: left + 'px', top: top + 'px' }
  enabledButtons()[0]?.focus()
}

watch(() => contextMenu.seq, () => { if (contextMenu.open) void place() })

function choose(item: ContextMenuItem) {
  if (item.disabled || item.divider) return
  closeContextMenu()
  previousFocus?.focus()
  item.onClick?.()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault(); closeContextMenu(); previousFocus?.focus(); return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const buttons = enabledButtons()
  if (!buttons.length) return
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'ArrowDown' ? (index + 1) % buttons.length : (index - 1 + buttons.length) % buttons.length
  buttons[next]?.focus()
}

const onDocClick = (e: MouseEvent) => {
  if (contextMenu.open && !menu.value?.contains(e.target as Node)) closeContextMenu()
}
const onScroll = (e: Event) => {
  if (contextMenu.open && !menu.value?.contains(e.target as Node)) closeContextMenu()
}
const onResize = () => { if (contextMenu.open) closeContextMenu() }
const onContextMenu = (e: MouseEvent) => {
  if (contextMenu.open && !menu.value?.contains(e.target as Node)) closeContextMenu()
}
const onUnhandledContextMenu = (event: MouseEvent) => {
  if (event.defaultPrevented) return
  event.preventDefault()
  const field = event.target
  if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && ['text', 'search', 'url', 'password'].includes(field.type))) {
    openTextContextMenu(event, field)
    return
  }
  const selection = window.getSelection()?.toString()
  if (selection) openContextMenu(event, [{ label: '复制', onClick: () => { void copyMenuText(selection) } }])
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('scroll', onScroll, true)
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('contextmenu', onUnhandledContextMenu)
  addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('scroll', onScroll, true)
  document.removeEventListener('contextmenu', onContextMenu, true)
  document.removeEventListener('contextmenu', onUnhandledContextMenu)
  removeEventListener('resize', onResize)
})
</script>

<template>
  <Teleport to="body">
  <div v-if="contextMenu.open" ref="menu" class="ctx-menu" :style="style" role="menu" tabindex="-1"
       @keydown="onKey" @contextmenu.prevent>
    <template v-for="(item, i) in contextMenu.items" :key="i">
      <div v-if="item.divider" class="ctx-sep" role="separator"></div>
      <button v-else class="ctx-item" :class="{ danger: item.danger }" role="menuitem"
              :disabled="item.disabled" :data-tooltip="item.title" @click.stop="choose(item)">
        {{ item.label }}
      </button>
    </template>
  </div>
  </Teleport>
</template>
