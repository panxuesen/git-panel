<script setup lang="ts">
import { ref } from 'vue'
import { updatePlanInput } from '../actions'
import type { SavedPlan } from '../lib/types'
import { app, run } from '../store'

const dialog = ref<HTMLDialogElement>()
const input = ref('')
const error = ref('')
const loading = ref(false)
let current: SavedPlan | null = null

function show(plan: SavedPlan) {
  current = plan
  input.value = plan.input
  error.value = ''
  dialog.value?.showModal()
}
const submit = run(async () => {
  if (!current || loading.value) return
  const text = input.value.trim()
  if (!text) { error.value = '请填写 wiki 链接或项目文字'; return }
  error.value = ''
  loading.value = true
  try {
    await updatePlanInput(current, text)
    dialog.value?.close()
  } catch (e) { error.value = (e as Error).message }
  finally { loading.value = false }
})
defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="plan-edit" aria-labelledby="plan-edit-title" @cancel="loading && $event.preventDefault()">
    <form @submit.prevent="submit">
      <div id="plan-edit-title" class="ask-title">编辑需求文案</div>
      <div class="ask-body">修改 wiki 链接或发布文案后保存：重新识别服务和 release 分支，把仓库切到最新的分支；需求中途新增的服务也会一起匹配。</div>
      <div class="ask-fields">
        <label class="ask-field">wiki 链接或项目文字
          <textarea id="plan-edit-input" v-model="input" rows="12" required spellcheck="false" :disabled="loading"
                    placeholder="http://wiki…/pages/viewpage.action?pageId=…&#10;&#10;或&#10;&#10;【平台公共】&#10;Story名称：…&#10;前端服务：…&#10;后端服务：…&#10;release分支：release-…"></textarea>
        </label>
      </div>
      <div v-if="error" class="ask-body plan-error" role="alert">{{ error }}</div>
      <div class="ask-actions">
        <button type="button" :disabled="loading" @click="dialog?.close()">取消</button>
        <button type="submit" class="primary" :disabled="app.busy || loading || !input.trim()">{{ loading ? '更新中…' : '保存并更新' }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.plan-edit{border:1px solid var(--line2);border-radius:12px;background:linear-gradient(180deg,var(--panel-3),var(--panel-2));color:var(--text);padding:15px 17px 13px;width:min(560px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-shadow:0 24px 64px rgba(0,0,0,.65),0 0 0 1px rgba(255,255,255,.04)}
.plan-edit::backdrop{background:rgba(3,7,12,.68);backdrop-filter:blur(4px)}
textarea{resize:vertical;background:var(--surface);border:1px solid var(--line2);border-radius:6px;padding:5px 7px;font:11.5px/1.5 var(--mono);color:var(--text)}
textarea:focus{outline:none;border-color:color-mix(in srgb,var(--accent) 65%,var(--line2));box-shadow:var(--focus)}
.plan-error{color:var(--red)}
</style>
