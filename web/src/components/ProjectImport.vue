<script setup lang="ts">
import { computed, ref } from 'vue'
import { importProject } from '../actions'
import type { ProjectPlan } from '../lib/types'
import { app, run } from '../store'

const emit = defineEmits<{ scan: [] }>()
const dialog = ref<HTMLDialogElement>()
const input = ref('')
const kind = ref<ProjectPlan['kind']>('all')
const username = ref('')
const secret = ref('')
const error = ref('')
const loading = ref(false)
const isLink = computed(() => /^https?:\/\/\S+$/i.test(input.value.trim()))
const roots = computed(() => app.scanRoots ?? app.scope?.scanRoots ?? [])
const KINDS = [['all', '所有'], ['frontend', '前端'], ['backend', '后端']] as const

function show() {
  input.value = app.plan?.input || ''
  kind.value = app.plan?.kind || 'all'
  error.value = ''
  dialog.value?.showModal()
}
const submit = run(async () => {
  error.value = ''
  loading.value = true
  try {
    await importProject(input.value.trim(), kind.value,
      isLink.value && secret.value ? { username: username.value, secret: secret.value } : undefined)
    secret.value = ''
    dialog.value?.close()
  } catch (e) { error.value = (e as Error).message }
  finally { loading.value = false }
})
defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="project-import" aria-labelledby="project-import-title" @cancel="loading && $event.preventDefault()">
    <form @submit.prevent="submit">
      <div id="project-import-title" class="ask-title">导入项目</div>
      <div class="ask-body">识别服务和 release 分支，列出本地找到的仓库并切换到对应分支。有未提交改动的仓库不会切换。</div>
      <div class="ask-fields">
        <label class="ask-field">wiki 链接或项目文字
          <textarea id="project-input" v-model="input" rows="11" required spellcheck="false" :disabled="loading"
                    placeholder="http://wiki…/pages/viewpage.action?pageId=…&#10;&#10;或&#10;&#10;【平台公共】&#10;Story名称：…&#10;前端服务：…&#10;后端服务：…&#10;release分支：release-…"></textarea>
        </label>
        <fieldset class="project-kinds" :disabled="loading">
          <legend>导入范围</legend>
          <label v-for="[value, label] in KINDS" :key="value"><input v-model="kind" type="radio" name="project-kind" :value="value">{{ label }}</label>
        </fieldset>
        <details v-if="isLink" class="project-login">
          <summary>wiki 登录信息（需要登录时填写，成功后保存在本机）</summary>
          <div class="ask-fields">
            <label class="ask-field">用户名（使用访问令牌时留空）
              <input v-model="username" autocomplete="off" :disabled="loading">
            </label>
            <label class="ask-field">密码或个人访问令牌
              <input v-model="secret" type="password" autocomplete="off" :disabled="loading">
            </label>
          </div>
        </details>
        <div class="project-roots" :title="roots.join('\n')">{{ roots.length ? `在 ${roots.length} 个目录中查找仓库` : '在扫描范围内查找仓库' }}
          <button type="button" class="mini" :disabled="loading" @click="emit('scan')">设置扫描范围</button>
        </div>
      </div>
      <div v-if="error" class="ask-body project-error" role="alert">{{ error }}</div>
      <div class="ask-actions">
        <button type="button" :disabled="loading" @click="dialog?.close()">取消</button>
        <button type="submit" class="primary" :disabled="app.busy || !input.trim()">{{ loading ? '识别并切换中…' : '导入并切换分支' }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.project-import{border:1px solid var(--line2);border-radius:10px;background:#182226;color:var(--text);padding:16px 18px 14px;width:min(560px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-shadow:0 18px 48px #000c}
.project-import::backdrop{background:#0009}
textarea{resize:vertical;background:#12191c;border:1px solid var(--line2);border-radius:6px;padding:6px 8px;font:12px/1.5 var(--mono);color:var(--text)}
textarea:focus{outline:none;border-color:var(--accent)}
.project-kinds{display:flex;gap:16px;border:0;margin:0;padding:0;font-size:12px}
.project-kinds legend{padding:0;margin-bottom:4px;color:var(--muted)}
.project-kinds label{display:flex;align-items:center;gap:5px}
.project-kinds input{margin:0;accent-color:var(--accent)}
.project-login{font-size:12px;color:var(--muted)}
.project-login summary{cursor:pointer}
.project-roots{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted)}
.project-error{color:#ff9292}
</style>
