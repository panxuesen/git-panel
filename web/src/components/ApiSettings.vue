<script setup lang="ts">
import { ref } from 'vue'
import { call } from '../store'

const dialog = ref<HTMLDialogElement>()
const defaultConfig = () => ({ mode: 'agent', protocol: 'openai', base_url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', api_key: '' })
const config = ref(defaultConfig())
const busy = ref(false)
const status = ref('')
const error = ref(false)

async function open() {
  status.value = ''
  config.value = defaultConfig()
  busy.value = true
  dialog.value?.showModal()
  try {
    config.value = await call('ai_config')
    error.value = false
  } catch (e) {
    error.value = true
    status.value = String(e)
  } finally { busy.value = false }
}

async function submit(test: boolean) {
  busy.value = true
  status.value = ''
  error.value = false
  try {
    const result = await call(test ? 'test_ai_config' : 'save_ai_config', { config: config.value })
    status.value = test ? '连接成功：' + result.message : '配置已保存'
    if (!test) dialog.value?.close()
  } catch (e) {
    error.value = true
    status.value = String(e)
  } finally { busy.value = false }
}
</script>

<template>
  <button class="mini" @click="open">API 配置</button>
  <dialog ref="dialog" class="api-settings" aria-labelledby="api-settings-title">
    <div id="api-settings-title" class="ask-title">提交信息生成设置</div>
    <div class="ask-body">默认跟随当前 Agent。也可以设置自定义 API，生成时会将暂存区差异发送给所选模型服务。</div>
    <div v-if="config.mode === 'api'" class="api-recommendation">
      <span>推荐使用 Groq · GPT-OSS-120B（免费额度每日刷新，速度快）</span>
      <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">申请 API Key ↗</a>
    </div>
    <form @submit.prevent="submit(false)">
      <div class="ask-fields">
        <label class="ask-field">生成方式
          <select v-model="config.mode" :disabled="busy">
            <option value="agent">跟随当前 Agent</option>
            <option value="api">自定义 API</option>
          </select>
        </label>
        <template v-if="config.mode === 'api'">
          <label class="ask-field">接口类型
            <select v-model="config.protocol" :disabled="busy">
              <option value="openai">OpenAI 兼容（Chat Completions）</option>
              <option value="anthropic">Anthropic 兼容（Messages）</option>
            </select>
          </label>
          <label class="ask-field">Base URL
            <input v-model.trim="config.base_url" required type="url" placeholder="https://openrouter.ai/api/v1" :disabled="busy">
          </label>
          <label class="ask-field">模型 ID
            <input v-model.trim="config.model" required placeholder="openrouter/free" :disabled="busy">
          </label>
          <label class="ask-field">API Key（免密接口可留空）
            <input v-model="config.api_key" type="password" autocomplete="off" :disabled="busy">
          </label>
        </template>
      </div>
      <div v-if="status" class="ask-body" :style="{ color: error ? 'var(--red)' : undefined }" role="status">{{ status }}</div>
      <div class="ask-actions">
        <button type="button" :disabled="busy" @click="dialog?.close()">关闭</button>
        <button type="button" :disabled="busy || (config.mode === 'api' && (!config.model || !config.base_url))" @click="submit(true)">{{ busy ? '处理中…' : '测试连接' }}</button>
        <button type="submit" class="primary" :disabled="busy">保存</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.api-settings { border: 1px solid var(--line2); border-radius: 12px; background: linear-gradient(180deg, var(--panel-3), var(--panel-2)); color: var(--text); padding: 15px 17px 13px; width: min(460px, calc(100vw - 32px)); box-shadow: 0 24px 64px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.04); }
.api-settings::backdrop { background: rgba(3,7,12,.68); backdrop-filter: blur(4px); }
.api-recommendation { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin-top: 10px; padding: 8px 9px; border: 1px solid var(--line2); border-radius: 6px; background: var(--surface); font-size: 11.5px; color: var(--muted); }
.api-recommendation a { color: var(--accent); white-space: nowrap; text-decoration: underline; text-underline-offset: 3px; }
.ask-field select { padding: 5px 22px 5px 7px; background-color: var(--surface); color: var(--text); border: 1px solid var(--line2); border-radius: 6px; }
</style>
