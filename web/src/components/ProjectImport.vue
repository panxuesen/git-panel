<script setup lang="ts">
import UiModal from './UiModal.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { authorizeWiki, authorizeWikiViaBrowser, importProject } from '../actions'
import type { ProjectPlan } from '../lib/types'
import { app, run } from '../store'

const emit = defineEmits<{ scan: [] }>()
const dialog = ref<InstanceType<typeof UiModal>>()
const input = ref('')
const kind = ref<ProjectPlan['kind']>('all')
const username = ref('')
const secret = ref('')
const error = ref('')
const loading = ref(false)
const authorizing = ref(false)
const browserAuthing = ref(false)
const authStatus = ref('')
const passwordOpen = ref(false)
const usernameInput = ref<HTMLInputElement>()
const secretInput = ref<HTMLInputElement>()
let browserAuthSeq = 0
const isLink = computed(() => /^https?:\/\/\S+$/i.test(input.value.trim()))
const roots = computed(() => app.scanRoots ?? app.scope?.scanRoots ?? [])
const KINDS = [['all', '所有'], ['frontend', '前端'], ['backend', '后端']] as const

function cancelBrowserAuth() {
  browserAuthSeq++
  browserAuthing.value = false
}

function show() {
  input.value = app.plan?.input || ''
  kind.value = app.plan?.kind || 'all'
  error.value = ''
  authStatus.value = ''
  passwordOpen.value = false
  cancelBrowserAuth()
  dialog.value?.showModal()
}
watch(input, () => { authStatus.value = ''; if (!loading.value) error.value = '' })

// 网页授权: reuse the wiki session of a local browser; when the browser is not signed in yet,
// the server opens the wiki page and this dialog waits for the sign-in to appear.
async function authorizeInBrowser() {
  if (!isLink.value || browserAuthing.value || loading.value) return
  const seq = ++browserAuthSeq
  browserAuthing.value = true
  error.value = ''
  authStatus.value = '正在读取浏览器中的 wiki 登录状态…如系统询问钥匙串权限，请点击「允许」'
  const link = input.value.trim()
  try {
    let result = await authorizeWikiViaBrowser(link, true)
    if (seq !== browserAuthSeq) return
    if (result.waiting) {
      authStatus.value = '已打开 wiki 页面：请在浏览器中登录，登录后会自动完成授权…'
      const deadline = Date.now() + 120000
      while (seq === browserAuthSeq && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 2500))
        if (seq !== browserAuthSeq) return
        result = await authorizeWikiViaBrowser(link, false)
        if (!result.waiting) break
      }
    }
    if (seq !== browserAuthSeq) return
    if (result.waiting) {
      authStatus.value = ''
      error.value = '没有检测到浏览器中的登录状态：请在浏览器登录后重试，或改用账号密码授权'
    } else {
      authStatus.value = '已授权' + (result.title ? '：' + result.title : '') + '，会话已保存在本机'
    }
  } catch (e) {
    if (seq === browserAuthSeq) {
      authStatus.value = ''
      error.value = (e as Error).message
    }
  } finally {
    if (seq === browserAuthSeq) browserAuthing.value = false
  }
}

// 账号授权: verify the login against the wiki and save the session; the dialog stays open.
const authorize = run(async () => {
  if (!isLink.value || !secret.value.trim()) return
  authorizing.value = true
  error.value = ''
  authStatus.value = ''
  try {
    const result = await authorizeWiki(input.value.trim(), { username: username.value.trim(), secret: secret.value.trim() })
    authStatus.value = '已授权' + (result.title ? '：' + result.title : '') + '，登录信息已保存在本机'
    secret.value = ''
  } catch (e) {
    error.value = (e as Error).message
  } finally { authorizing.value = false }
})

const submit = run(async () => {
  if (!input.value.trim() || loading.value || browserAuthing.value) return
  error.value = ''
  loading.value = true
  try {
    await importProject(input.value.trim(), kind.value,
      isLink.value && secret.value.trim() ? { username: username.value.trim(), secret: secret.value.trim() } : undefined)
    secret.value = ''
    authStatus.value = ''
    dialog.value?.close()
  } catch (e) {
    error.value = (e as Error).message
    // The wiki wants a sign-in: put the cursor where the login goes.
    if (isLink.value && /登录|授权|权限/.test(error.value)) {
      passwordOpen.value = true
      nextTick(() => (username.value.trim() ? secretInput.value : usernameInput.value)?.focus())
    }
  } finally { loading.value = false }
})
defineExpose({ show })
</script>

<template>
  <UiModal ref="dialog" class="project-import" aria-labelledby="project-import-title"
          @cancel="loading && $event.preventDefault()" @close="cancelBrowserAuth">
    <form novalidate @submit.prevent="submit">
      <div id="project-import-title" class="ask-title">导入项目</div>
      <div class="ask-body">识别服务和 release 分支，列出本地找到的仓库并切换到对应分支；有未提交改动的仓库会先自动储藏再切换。导入的需求会保存在需求列表里，之后可随时点击切换。</div>
      <div class="ask-fields">
        <label class="ask-field">wiki 链接或项目文字
          <textarea id="project-input" v-model="input" rows="11" required spellcheck="false" :disabled="loading || browserAuthing"
                    placeholder="http://wiki…/pages/viewpage.action?pageId=…&#10;&#10;或&#10;&#10;【平台公共】&#10;Story名称：…&#10;前端服务：…&#10;后端服务：…&#10;release分支：release-…"></textarea>
        </label>
        <fieldset class="project-kinds" :disabled="loading || browserAuthing">
          <legend>导入范围</legend>
          <label v-for="[value, label] in KINDS" :key="value"><input v-model="kind" type="radio" name="project-kind" :value="value">{{ label }}</label>
        </fieldset>
        <fieldset v-if="isLink" class="project-auth" :disabled="loading || authorizing || browserAuthing">
          <legend>wiki 授权（成功后保存在本机）</legend>
          <div class="project-auth-row">
            <button type="button" class="mini" :disabled="browserAuthing || loading" @click="authorizeInBrowser">
              {{ browserAuthing ? '等待浏览器登录…' : '网页授权' }}
            </button>
            <span class="project-auth-tip">使用浏览器中已登录的 wiki 会话，无需输入密码</span>
          </div>
          <div class="project-password">
            <button type="button" class="project-disclosure" :aria-expanded="passwordOpen" aria-controls="project-password-fields" @click="passwordOpen = !passwordOpen"><span class="dd-caret" aria-hidden="true"></span>或使用账号密码授权</button>
            <div v-show="passwordOpen" id="project-password-fields">
            <div class="ask-fields">
              <label class="ask-field">用户名（使用访问令牌时留空）
                <input ref="usernameInput" v-model="username" autocomplete="off">
              </label>
              <label class="ask-field">密码或个人访问令牌
                <input ref="secretInput" v-model="secret" type="password" autocomplete="off">
              </label>
            </div>
            <div class="project-auth-row">
              <button type="button" class="mini" :disabled="!secret.trim()" @click="authorize">{{ authorizing ? '验证中…' : '账号授权' }}</button>
            </div>
            </div>
          </div>
          <div v-if="authStatus" class="project-auth-ok" :class="{ pending: browserAuthing }" role="status">{{ authStatus }}</div>
        </fieldset>
        <div class="project-roots" :data-tooltip="roots.join('\n')">{{ roots.length ? `在 ${roots.length} 个目录中查找仓库` : '在扫描范围内查找仓库' }}
          <button type="button" class="mini" :disabled="loading || browserAuthing" @click="emit('scan')">设置扫描范围</button>
        </div>
      </div>
      <div v-if="error" class="ask-body project-error" role="alert">{{ error }}</div>
      <div class="ask-actions">
        <button type="button" :disabled="loading" @click="dialog?.close()">取消</button>
        <button type="submit" class="primary" :disabled="app.busy || browserAuthing || !input.trim()">{{ loading ? '识别并切换中…' : '导入并切换分支' }}</button>
      </div>
    </form>
  </UiModal>
</template>

<style scoped>
textarea{resize:vertical;background:var(--surface);border:1px solid var(--line2);border-radius:6px;padding:5px 7px;font:11.5px/1.5 var(--mono);color:var(--text)}
textarea:focus{outline:none;border-color:color-mix(in srgb,var(--accent) 65%,var(--line2));box-shadow:var(--focus)}
.project-kinds{display:flex;gap:14px;border:0;margin:0;padding:0;font-size:11.5px}
.project-kinds legend{padding:0;margin-bottom:3px;color:var(--muted)}
.project-kinds label{display:flex;align-items:center;gap:5px}
.project-kinds input{margin:0;accent-color:var(--accent)}
.project-auth{border:0;margin:0;padding:0;min-width:0;font-size:11.5px;color:var(--muted)}
.project-auth legend{padding:0;margin-bottom:5px;color:var(--muted)}
.project-auth-row{display:flex;align-items:center;gap:7px;margin-top:5px}
.project-auth-ok{color:var(--green);overflow-wrap:anywhere;margin-top:5px}
.project-auth-ok.pending{color:var(--muted)}
.project-auth-tip{font-size:10.5px}
.project-password{margin-top:7px}
.project-disclosure{display:flex;align-items:center;gap:6px;border:0;background:none;box-shadow:none;padding:2px 0;color:var(--muted)}
.project-disclosure .dd-caret{transform:rotate(-90deg)}
.project-disclosure[aria-expanded="true"] .dd-caret{transform:none}
.project-password .ask-fields{margin-top:7px}
.project-roots{display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--muted)}
.project-error{color:var(--red)}
</style>
