/* In-page confirm dialog.
   window.confirm() is not available in every host (Claude's built-in browser answers it
   with Cancel), so confirmations use this dialog instead. */
import { reactive } from 'vue'
import { closeDropdown } from './dropdown'
import { hideTip } from './tip'

export interface AskField { label: string; value?: string; placeholder?: string; checkbox?: boolean }

export const askState = reactive({
  open: false,
  title: '',
  body: '',
  okText: '确定',
  fields: [] as (AskField & { value: string })[],
  resolve: null as null | ((ok: boolean) => void),
  seq: 0,
})

// Resolves true / false, or with fields their trimmed values on 确定 (null on cancel).
export function ask(message: string, okText?: string): Promise<boolean>
export function ask(message: string, okText: string, fields: AskField[]): Promise<string[] | null>
export function ask(message: string, okText = '确定', fields?: AskField[]): Promise<any> {
  askState.resolve?.(false)
  const [head, ...rest] = message.split('\n')
  closeDropdown(); hideTip()
  return new Promise(resolve => {
    Object.assign(askState, {
      open: true, title: head, body: rest.join('\n').trim(), okText,
      fields: (fields || []).map(f => ({ ...f, value: f.value || '' })),
      seq: askState.seq + 1,
      resolve: (ok: boolean) => {
        askState.resolve = null
        askState.open = false
        resolve(fields ? (ok ? askState.fields.map(f => f.value.trim()) : null) : ok)
      },
    })
  })
}
