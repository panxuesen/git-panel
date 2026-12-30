<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { closeDropdown, ddIsOpen, openDropdown, toggleDropdown, type DdConfig, type DdItem } from '../ui/dropdown'

const props = defineProps<{
  id: string
  modelValue: string
  options: DdItem[]
  disabled?: boolean
  searchable?: boolean
  minWidth?: number
  placeholder?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; change: [value: string] }>()
const label = computed(() => props.options.find(item => item.value === props.modelValue)?.label || props.placeholder || '请选择')
const config: DdConfig = {
  id: props.id,
  items: () => props.options,
  value: () => props.modelValue,
  get searchable() { return props.searchable },
  get minWidth() { return props.minWidth || 160 },
  onSelect: item => { emit('update:modelValue', item.value); emit('change', item.value) },
}
const expanded = computed(() => ddIsOpen(props.id))
function keydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    openDropdown(config, event.currentTarget as HTMLElement)
  }
}
watch(() => props.disabled, disabled => { if (disabled && expanded.value) closeDropdown() })
onBeforeUnmount(() => { if (expanded.value) closeDropdown() })
</script>

<template>
  <button :id="id" type="button" class="dd ui-select" :disabled="disabled" aria-haspopup="listbox"
          :aria-expanded="expanded" :aria-controls="expanded ? 'dd-listbox' : undefined"
          @click.stop="toggleDropdown(config, $event.currentTarget as HTMLElement)" @keydown="keydown">
    <span class="dd-label">{{ label }}</span><span class="dd-caret" aria-hidden="true"></span>
  </button>
</template>
