<script setup lang="ts">
import type { TreeEntry } from '../lib/types'
import FileIcon from './FileIcon.vue'

defineProps<{
  repo: string
  parent: string
  depth: number
  entries: TreeEntry[]
  open: Set<string>
  loading: Set<string>
  errors: Map<string, string>
  children: (repo: string, path: string) => TreeEntry[]
  activeKey: string
}>()
const emit = defineEmits<{
  toggle: [repo: string, path: string]
  file: [repo: string, path: string]
  menu: [repo: string, entry: TreeEntry, event: MouseEvent]
}>()
</script>

<template>
  <div class="tree-level" role="group">
    <template v-for="entry in entries" :key="entry.path">
      <button class="tree-item" :class="{ active: activeKey === 'file:' + repo + ':' + entry.path, ignored: entry.ignored }"
              :style="{ paddingLeft: (depth * 12 + 4) + 'px' }"
              :aria-expanded="entry.kind === 'dir' ? open.has(entry.path) : undefined"
              :data-tooltip="entry.path + (entry.ignored ? '\n已被 Git 忽略' : '')"
              @click.stop="entry.kind === 'dir' ? emit('toggle', repo, entry.path) : emit('file', repo, entry.path)"
              @contextmenu.prevent.stop="emit('menu', repo, entry, $event)">
        <span class="tree-caret" aria-hidden="true">{{ entry.kind === 'dir' ? (open.has(entry.path) ? '▾' : '▸') : '' }}</span>
        <FileIcon :name="entry.name" :kind="entry.kind" :open="entry.kind === 'dir' && open.has(entry.path)" />
        <span class="tree-name">{{ entry.name }}</span>
        <span v-if="loading.has(entry.path)" class="tree-loading">读取中…</span>
      </button>
      <template v-if="entry.kind === 'dir' && open.has(entry.path)">
        <div v-if="errors.get(entry.path)" class="tree-message" :style="{ paddingLeft: ((depth + 1) * 12 + 4) + 'px' }">{{ errors.get(entry.path) }}</div>
        <RepoTree v-else :repo="repo" :parent="entry.path" :depth="depth + 1" :entries="children(repo, entry.path)"
                  :open="open" :loading="loading" :errors="errors" :children="children" :active-key="activeKey"
                  @toggle="(r, p) => emit('toggle', r, p)" @file="(r, p) => emit('file', r, p)"
                  @menu="(r, e, ev) => emit('menu', r, e, ev)" />
      </template>
    </template>
  </div>
</template>
