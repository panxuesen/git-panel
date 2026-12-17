/* Hover card for a commit in the graph: shown after 350 ms, hidden shortly after the mouse
   leaves the row (later when the card sits in the far 差异 column, so it can be reached). */
import { markRaw, reactive } from 'vue'
import type { CommitDetail } from '../lib/types'

export const tip = reactive({
  info: null as CommitDetail | null,
  row: null as HTMLElement | null,
  far: false,
})

let tipTimer = 0, hideTimer = 0

export function scheduleTip(row: HTMLElement, load: () => Promise<CommitDetail>) {
  clearTimeout(hideTimer); clearTimeout(tipTimer)
  tipTimer = window.setTimeout(async () => {
    try {
      const info = await load()
      if (!row.isConnected || !row.matches(':hover')) return
      tip.row = markRaw(row)
      tip.info = info
    } catch (_) { /* a stale hover just shows nothing */ }
  }, 350)
}

export function scheduleHide() {
  clearTimeout(tipTimer)
  hideTimer = window.setTimeout(hideTip, tip.far ? 600 : 180)
}

export function keepTip() { clearTimeout(hideTimer) }

export function hideTip() {
  clearTimeout(tipTimer)
  tip.info = null
  tip.row = null
}
