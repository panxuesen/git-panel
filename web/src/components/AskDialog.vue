<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { askState } from '../ui/ask'

const dialog = ref<HTMLDialogElement>()
const okButton = ref<HTMLButtonElement>()
const inputs = ref<HTMLInputElement[]>([])

watch(() => askState.seq, async () => {
  if (!askState.open) return
  const d = dialog.value!
  if (d.open) d.close('cancel')
  d.returnValue = 'cancel'
  d.showModal()
  await nextTick()
  ;(inputs.value[0] || okButton.value)?.focus()
})
watch(() => askState.open, open => { if (!open && dialog.value?.open) dialog.value.close() })

function onClose() { askState.resolve?.(dialog.value!.returnValue === 'ok') }
// Enter would submit the form through its first button (取消), so treat it as 确定.
function onEnter(e: KeyboardEvent) {
  if (e.isComposing) return
  e.preventDefault()
  dialog.value!.close('ok')
}
function onBackdrop(e: MouseEvent) { if (e.target === dialog.value) dialog.value!.close('cancel') }
</script>

<template>
  <dialog id="ask" ref="dialog" aria-labelledby="ask-title" @close="onClose" @click="onBackdrop">
    <form method="dialog">
      <div id="ask-title" class="ask-title">{{ askState.title }}</div>
      <div v-if="askState.body" class="ask-body">{{ askState.body }}</div>
      <div v-if="askState.fields.length" class="ask-fields">
        <label v-for="(f, i) in askState.fields" :key="i" class="ask-field">
          <span>{{ f.label }}</span>
          <input ref="inputs" v-model="f.value" type="text" :placeholder="f.placeholder || ''"
                 spellcheck="false" autocomplete="off" @keydown.enter="onEnter">
        </label>
      </div>
      <div class="ask-actions">
        <button value="cancel" formnovalidate>取消</button>
        <button ref="okButton" value="ok" class="primary">{{ askState.okText }}</button>
      </div>
    </form>
  </dialog>
</template>
