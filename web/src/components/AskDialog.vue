<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import UiModal from './UiModal.vue'
import { askState } from '../ui/ask'

const dialog = ref<InstanceType<typeof UiModal>>()
const cancelButton = ref<HTMLButtonElement>()
const inputs = ref<HTMLInputElement[]>([])

watch(() => askState.seq, async () => {
  if (!askState.open) return
  const d = dialog.value!
  d.showModal()
  await nextTick()
  ;(inputs.value[0] || cancelButton.value)?.focus()
})
watch(() => askState.open, open => { if (!open && dialog.value?.open) dialog.value.close() })

function onClose(value: string) { askState.resolve?.(value === 'ok') }
// Keep IME composition separate from confirming the form.
function onEnter(e: KeyboardEvent) {
  if (e.isComposing) return
  e.preventDefault()
  dialog.value!.close('ok')
}
</script>

<template>
  <UiModal id="ask" ref="dialog" aria-labelledby="ask-title" close-on-backdrop @close="onClose">
    <form @submit.prevent="dialog?.close('ok')">
      <div id="ask-title" class="ask-title">{{ askState.title }}</div>
      <div v-if="askState.body" class="ask-body">{{ askState.body }}</div>
      <div v-if="askState.fields.length" class="ask-fields">
        <label v-for="(f, i) in askState.fields" :key="i" class="ask-field" :class="{ 'ask-check': f.checkbox }">
          <template v-if="f.checkbox">
            <input v-model="f.value" type="checkbox" true-value="true" false-value="false">
            <span>{{ f.label }}</span>
          </template>
          <template v-else>
            <span>{{ f.label }}</span>
            <input ref="inputs" v-model="f.value" type="text" :placeholder="f.placeholder || ''"
                   spellcheck="false" autocomplete="off" @keydown.enter="onEnter">
          </template>
        </label>
      </div>
      <div class="ask-actions">
        <button ref="cancelButton" type="button" @click="dialog?.close('cancel')">取消</button>
        <button type="submit" value="ok" class="primary">{{ askState.okText }}</button>
      </div>
    </form>
  </UiModal>
</template>
