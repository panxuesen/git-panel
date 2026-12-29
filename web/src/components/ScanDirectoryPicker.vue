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
.scan-dialog{border:1px solid var(--line2);border-radius:12px;background:linear-gradient(180deg,var(--panel-3),var(--panel-2));color:var(--text);padding:15px 17px 13px;width:min(580px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-shadow:0 24px 64px rgba(0,0,0,.65),0 0 0 1px rgba(255,255,255,.04)}
.scan-dialog::backdrop{background:rgba(3,7,12,.68);backdrop-filter:blur(4px)}
.scan-status{display:flex;align-items:center;gap:7px;padding:7px 9px;margin-top:7px;border-radius:6px;background:var(--hover);color:var(--accent);font-size:11.5px;overflow-wrap:anywhere}
.scan-spinner{display:inline-block;flex:none;width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:gp-spin .7s linear infinite}
.scan-initial-loading{height:100%;display:flex;align-items:center;justify-content:center;gap:9px;color:var(--muted)}
.scan-locations{display:flex;flex-wrap:wrap;gap:4px;margin:10px 0 7px}
.scan-path,.scan-folder,.scan-selected-item,.scan-selection-head{display:flex;align-items:center;gap:7px}
.scan-path span,.scan-selected-item span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11.5px var(--mono)}
.scan-filter{width:100%;margin:7px 0;padding:5px 7px;background:var(--surface);border:1px solid var(--line2);border-radius:6px;color:var(--text);box-shadow:inset 0 1px 2px rgba(0,0,0,.35)}
.scan-filter:focus{outline:none;border-color:color-mix(in srgb,var(--accent) 65%,var(--line2));box-shadow:var(--focus)}
.scan-folder-list,.scan-selected{border:1px solid var(--line2);border-radius:6px;overflow:auto;background:var(--surface)}
.scan-folder-list{height:min(240px,30vh)}
.scan-selected{max-height:110px}
.scan-folder{padding:2px 7px}
.scan-folder button{display:flex;align-items:center;justify-content:space-between;flex:1;min-width:0;background:transparent;border:0;text-align:left;padding:2px 5px;box-shadow:none}
.scan-folder:hover{background:var(--hover)}
.scan-selection-head{justify-content:space-between;margin:10px 0 5px}
.scan-selected-item{padding:3px 7px}
.scan-empty{padding:7px;color:var(--muted);font-size:11.5px}
</style>
