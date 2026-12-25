<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { fileIcon } from '../lib/fileIcons'

const props = defineProps<{ name: string; kind: 'dir' | 'file'; open?: boolean }>()
const icon = computed(() => fileIcon(props.name, props.kind, props.open))
</script>

<template>
  <span class="file-type-icon" :class="{ open: kind === 'dir' && open }" aria-hidden="true">
    <Icon :icon="icon" width="17" height="17" />
  </span>
</template>
