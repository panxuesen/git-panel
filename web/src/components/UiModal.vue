<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { closeDropdown, dd } from '../ui/dropdown'
import { closeContextMenu, contextMenu } from '../ui/contextMenu'
import { modalStack, updateModalIsolation } from '../ui/modal'
import { hideTip } from '../ui/tip'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ closeOnBackdrop?: boolean }>()
const emit = defineEmits<{ close: [value: string]; cancel: [event: Event] }>()
const key = Symbol('modal')
const open = ref(false)
const surface = ref<HTMLElement>()
const index = computed(() => modalStack.indexOf(key))
const top = computed(() => modalStack.at(-1) === key)
let previousFocus: HTMLElement | null = null

function focusables() {
  return [...(surface.value?.querySelectorAll<HTMLElement>('button, input, textarea, a[href], [tabindex]') || [])]
    .filter(el => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0)
}
function showModal() {
  if (open.value) return
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  closeDropdown()
  closeContextMenu()
  hideTip()
  modalStack.push(key)
  open.value = true
  updateModalIsolation()
  nextTick(() => { if (top.value) (focusables()[0] || surface.value)?.focus() })
}
function close(value = '') {
  if (!open.value) return
  const wasTop = top.value
  if (wasTop) { closeDropdown(); closeContextMenu() }
  modalStack.splice(index.value, 1)
  open.value = false
  updateModalIsolation()
  emit('close', value)
  if (wasTop) nextTick(() => previousFocus?.isConnected && previousFocus.focus())
}
function cancel() {
  const event = new Event('cancel', { cancelable: true })
  emit('cancel', event)
  if (!event.defaultPrevented) close('cancel')
}
function onKey(event: KeyboardEvent) {
  if (!open.value || !top.value || event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape') {
    if (dd.config || contextMenu.open) return
    event.preventDefault()
    cancel()
  } else if (event.key === 'Tab' && !dd.config && !contextMenu.open) {
    const items = focusables()
    const active = document.activeElement
    const first = items[0], last = items.at(-1)
    if (!first || !surface.value?.contains(active) || (event.shiftKey ? active === first : active === last)) {
      event.preventDefault()
      ;((event.shiftKey ? last : first) || surface.value)?.focus()
    }
  }
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  if (open.value) {
    modalStack.splice(index.value, 1)
    updateModalIsolation()
  }
})
defineExpose({ open, showModal, close })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ui-modal-overlay" :style="{ zIndex: 100 + index * 2 }" :inert="!top"
         @click.self="props.closeOnBackdrop && cancel()">
      <div ref="surface" v-bind="$attrs" class="ui-modal-surface" role="dialog" aria-modal="true" tabindex="-1">
        <slot />
      </div>
    </div>
  </Teleport>
</template>
