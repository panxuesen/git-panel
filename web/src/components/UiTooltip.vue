<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dd } from '../ui/dropdown'
import { modalStack } from '../ui/modal'

const text = ref('')
const element = ref<HTMLElement>()
const position = ref({ left: '0px', top: '0px' })
let anchor: HTMLElement | null = null
let timer = 0
let generation = 0

function hide() {
  generation++
  clearTimeout(timer)
  anchor = null
  text.value = ''
}
function find(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-tooltip]') : null
}
function schedule(target: EventTarget | null) {
  const next = find(target)
  if (anchor === next) return
  hide()
  if (!next?.dataset.tooltip?.trim()) return
  anchor = next
  const current = generation
  timer = window.setTimeout(async () => {
    if (current !== generation || !next.isConnected) return
    text.value = next.dataset.tooltip || ''
    await nextTick()
    if (current !== generation || !element.value) return
    const bounds = next.getBoundingClientRect()
    const { width, height } = element.value.getBoundingClientRect()
    const left = Math.max(8, Math.min(bounds.left + (bounds.width - width) / 2, innerWidth - width - 8))
    const top = bounds.bottom + height + 8 < innerHeight ? bounds.bottom + 6 : Math.max(8, bounds.top - height - 6)
    position.value = { left: left + 'px', top: top + 'px' }
  }, 450)
}
function pointerover(event: PointerEvent) { if (event.pointerType !== 'touch') schedule(event.target) }
function pointerout(event: PointerEvent) { if (anchor && find(event.relatedTarget) !== anchor) hide() }
function focusin(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) schedule(event.target)
}
function focusout() { hide() }
function keydown(event: KeyboardEvent) { if (event.key === 'Escape') hide() }
function cancelOnMove() { if (anchor && !anchor.isConnected) hide() }
watch(() => [dd.seq, modalStack.length], hide)
onMounted(() => {
  document.addEventListener('pointerover', pointerover)
  document.addEventListener('pointerout', pointerout)
  document.addEventListener('pointermove', cancelOnMove)
  document.addEventListener('pointerdown', hide)
  document.addEventListener('focusin', focusin)
  document.addEventListener('focusout', focusout)
  document.addEventListener('keydown', keydown)
  document.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
})
onBeforeUnmount(() => {
  hide()
  document.removeEventListener('pointerover', pointerover)
  document.removeEventListener('pointerout', pointerout)
  document.removeEventListener('pointermove', cancelOnMove)
  document.removeEventListener('pointerdown', hide)
  document.removeEventListener('focusin', focusin)
  document.removeEventListener('focusout', focusout)
  document.removeEventListener('keydown', keydown)
  document.removeEventListener('scroll', hide, true)
  window.removeEventListener('resize', hide)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="text" ref="element" class="ui-tooltip" role="tooltip" :style="position">{{ text }}</div>
  </Teleport>
</template>
