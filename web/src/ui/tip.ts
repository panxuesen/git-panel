/* Detail card for a commit in the graph: opened by clicking the commit description and
   closed by clicking it again, clicking elsewhere, pressing Esc or scrolling. */
import { markRaw, reactive } from 'vue'
import type { CommitDetail } from '../lib/types'

export const tip = reactive({
  info: null as CommitDetail | null,
  row: null as HTMLElement | null,
  anchor: null as HTMLElement | null,
})

let tipToken = 0

export async function toggleTip(row: HTMLElement, anchor: HTMLElement, load: () => Promise<CommitDetail>) {
  if (tip.row === row && tip.info) { hideTip(); return }
  const token = ++tipToken
  tip.info = null
  tip.row = null
  tip.anchor = null
  try {
    const info = await load()
    if (token !== tipToken || !row.isConnected || !anchor.isConnected) return
    tip.row = markRaw(row)
    tip.anchor = markRaw(anchor)
    tip.info = info
  } catch (_) { /* a stale click just shows nothing */ }
}

export function hideTip() {
  tipToken++
  tip.info = null
  tip.row = null
  tip.anchor = null
}
