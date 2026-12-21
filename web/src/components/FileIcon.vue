<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ name: string; kind: 'dir' | 'file'; open?: boolean }>()

const type = computed(() => {
  if (props.kind === 'dir') return 'folder'
  const lower = props.name.toLowerCase()
  const base = lower.split('/').at(-1) || lower
  if (['dockerfile', 'makefile', 'license', 'readme', '.gitignore', '.gitattributes', '.env'].includes(base)) return base.replace(/^\./, '')
  const ext = base.includes('.') ? base.split('.').at(-1)! : ''
  if (['ts', 'tsx'].includes(ext)) return 'ts'
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'js'
  if (['vue'].includes(ext)) return 'vue'
  if (['html', 'htm'].includes(ext)) return 'html'
  if (['css', 'scss', 'sass', 'less'].includes(ext)) return 'css'
  if (['json', 'jsonc'].includes(ext)) return 'json'
  if (['md', 'mdx'].includes(ext)) return 'markdown'
  if (['py', 'pyw'].includes(ext)) return 'python'
  if (['java', 'kt', 'kts', 'cs', 'go', 'rs', 'swift', 'php', 'rb'].includes(ext)) return ext
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'].includes(ext)) return 'image'
  if (['yml', 'yaml', 'toml', 'ini', 'conf'].includes(ext)) return 'config'
  if (['sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd'].includes(ext)) return 'terminal'
  if (['zip', 'gz', 'tar', '7z', 'rar'].includes(ext)) return 'archive'
  return 'file'
})

const label = computed(() => type.value === 'folder' ? '' : ({
  ts: 'TS', js: 'JS', vue: 'V', html: '<>', css: '#', json: '{}', markdown: 'M↓', python: 'Py',
  java: 'J', kt: 'K', kts: 'K', cs: 'C#', go: 'Go', rs: 'Rs', swift: 'S', php: 'P', rb: 'Rb',
  image: '▧', config: '⚙', terminal: '>_', archive: '▣', dockerfile: 'D', makefile: 'M',
  license: '§', readme: 'i', gitignore: 'G', gitattributes: 'G', env: '•', file: '·',
} as Record<string, string>)[type.value] || '·')
</script>

<template>
  <span class="file-type-icon" :class="'file-type-' + type" aria-hidden="true">
    <svg v-if="type === 'folder'" viewBox="0 0 18 16">
      <path :d="open ? 'M1.5 4h6l1.4 1.6h7.6l-1.7 8H2.2z' : 'M1.5 3h5.7l1.5 1.7h7.8v8.8h-15z'" />
    </svg>
    <span v-else>{{ label }}</span>
  </span>
</template>
