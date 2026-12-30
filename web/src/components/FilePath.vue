<script setup lang="ts">
import { computed } from 'vue'
import { splitPath } from '../lib/format'

const props = defineProps<{ path: string; old?: string }>()
const p = computed(() => splitPath(props.path, props.old))
</script>

<template>
  <span class="path" :data-tooltip="p.title">{{ p.name }}<span v-if="p.dir" class="dir">{{ p.dir }}</span></span>
</template>
