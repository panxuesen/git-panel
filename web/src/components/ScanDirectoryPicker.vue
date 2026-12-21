<script setup lang="ts">
import { computed, ref } from 'vue'
import { app, call } from '../store'

interface Directory { name: string; path: string }
interface DirectoryListing {
  path: string
  parent: string | null
  directories: Directory[]
  locations: Directory[]
}

const emit = defineEmits<{ save: [roots: string[]] }>()
const dialog = ref<HTMLDialogElement>()
const listing = ref<DirectoryListing>()
const selected = ref<string[]>([])
const loading = ref(false)
const loadingPath = ref('')
const error = ref('')
const filter = ref('')
const directories = computed(() => listing.value?.directories.filter(d =>
  d.name.toLowerCase().includes(filter.value.toLowerCase())) || [])
let request = 0

async function browse(path?: string) {
  const token = ++request
  loading.value = true
  loadingPath.value = path || '用户目录'
  error.value = ''
  try {
    const result = await call<DirectoryListing>('scan_directories', { path })
    if (token !== request) return
    listing.value = result
    filter.value = ''
  } catch (e) {
    if (token === request) error.value = (e as Error).message
  } finally {
    if (token === request) loading.value = false
  }
}

function show() {
  selected.value = [...(app.scanRoots ?? app.scope?.scanRoots ?? [])]
  listing.value = undefined
  filter.value = ''
  dialog.value?.showModal()
  void browse()
}
function toggle(path: string) {
  const index = selected.value.indexOf(path)
  if (index === -1) selected.value.push(path)
  else selected.value.splice(index, 1)
}
function save() {
  dialog.value?.close()
  emit('save', [...selected.value])
}
function close() {
  request++
  loading.value = false
}
defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="scan-dialog" aria-labelledby="scan-title" @close="close">
    <div id="scan-title" class="ask-title">设置扫描范围</div>
    <div class="ask-body">勾选多个目录，保存后扫描其中的 Git 仓库。</div>
    <div v-if="loading" class="scan-status" role="status" aria-live="polite">
      <span class="scan-spinner" aria-hidden="true"></span>
      <span>正在加载目录… {{ loadingPath }}</span>
    </div>
    <div class="scan-locations">
      <button v-for="location in listing?.locations" :key="location.path" class="mini"
              :title="location.path" @click="browse(location.path)">{{ location.name }}</button>
    </div>
    <div class="scan-path">
      <button class="mini" :disabled="!listing?.parent" @click="browse(listing?.parent || undefined)">↑ 上一级</button>
      <span :title="listing?.path">{{ listing?.path }}</span>
      <button class="mini" :disabled="!listing" @click="listing && toggle(listing.path)">
        {{ listing && selected.includes(listing.path) ? '取消选择' : '选择当前目录' }}
      </button>
    </div>
    <input v-model="filter" class="scan-filter" placeholder="筛选当前目录" aria-label="筛选当前目录">
    <div class="scan-folder-list" :aria-busy="loading">
      <div v-if="error" class="scan-empty" role="alert">{{ error }}</div>
      <div v-if="!listing && loading" class="scan-initial-loading" aria-hidden="true">
        <span class="scan-spinner"></span><span>正在读取目录，请稍候</span>
      </div>
      <template v-else-if="listing">
        <div v-for="folder in directories" :key="folder.path" class="scan-folder">
          <input type="checkbox" :checked="selected.includes(folder.path)" :aria-label="'选择 ' + folder.name"
                 @change="toggle(folder.path)">
          <button :title="folder.path" @click="browse(folder.path)">{{ folder.name }} <span aria-hidden="true">›</span></button>
        </div>
        <div v-if="!directories.length" class="scan-empty">没有子目录</div>
      </template>
    </div>
    <div class="scan-selection-head">
      <strong>已选择 {{ selected.length }} 个目录</strong>
      <button class="mini" :disabled="!selected.length" @click="selected = []">清空选择</button>
    </div>
    <div class="scan-selected">
      <div v-for="path in selected" :key="path" class="scan-selected-item">
        <span :title="path">{{ path }}</span>
        <button class="mini" :aria-label="'移除 ' + path" @click="toggle(path)">移除</button>
      </div>
      <div v-if="!selected.length" class="scan-empty">未选择目录，将不扫描任何仓库</div>
    </div>
    <div class="ask-actions">
      <button @click="dialog?.close()">取消</button>
      <button class="primary" @click="save">保存并扫描</button>
    </div>
  </dialog>
</template>

<style scoped>
.scan-dialog{border:1px solid var(--line2);border-radius:10px;background:#182226;color:var(--text);padding:16px 18px 14px;width:min(580px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-shadow:0 18px 48px #000c}
.scan-dialog::backdrop{background:#0009}
.scan-status{display:flex;align-items:center;gap:8px;padding:8px 10px;margin-top:8px;border-radius:6px;background:var(--hover);color:var(--accent);font-size:12px;overflow-wrap:anywhere}
.scan-spinner{display:inline-block;flex:none;width:15px;height:15px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:gp-spin .7s linear infinite}
.scan-initial-loading{height:100%;display:flex;align-items:center;justify-content:center;gap:10px;color:var(--muted)}
.scan-locations{display:flex;flex-wrap:wrap;gap:5px;margin:12px 0 8px}
.scan-path,.scan-folder,.scan-selected-item,.scan-selection-head{display:flex;align-items:center;gap:8px}
.scan-path span,.scan-selected-item span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px var(--mono)}
.scan-filter{width:100%;margin:8px 0;padding:6px 8px}
.scan-folder-list,.scan-selected{border:1px solid var(--line2);border-radius:6px;overflow:auto;background:var(--bg)}
.scan-folder-list{height:min(240px,30vh)}
.scan-selected{max-height:110px}
.scan-folder{padding:3px 8px}
.scan-folder button{display:flex;align-items:center;justify-content:space-between;flex:1;min-width:0;background:transparent;border:0;text-align:left;padding:3px 5px}
.scan-folder:hover{background:var(--hover)}
.scan-selection-head{justify-content:space-between;margin:12px 0 6px}
.scan-selected-item{padding:4px 8px}
.scan-empty{padding:8px;color:var(--muted);font-size:12px}
</style>
