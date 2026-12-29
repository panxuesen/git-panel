/* Commit details appear after a short hover. The delayed close lets the pointer
   reach the card and use its copy and GitHub actions. */
import { markRaw, reactive } from 'vue'
import type { CommitDetail } from '../lib/types'

export const tip = reactive({
  info: null as CommitDetail | null,
  row: null as HTMLElement | null,
})

let tipTimer = 0, hideTimer = 0, tipToken = 0

export function scheduleTip(row: HTMLElement, load: () => Promise<CommitDetail>) {
  clearTimeout(hideTimer)
  clearTimeout(tipTimer)
  const token = ++tipToken
  if (tip.row === row && tip.info) return
  tipTimer = window.setTimeout(async () => {
    tip.info = null
    tip.row = null
    try {
      const info = await load()
      if (token !== tipToken || !row.isConnected || !row.matches(':hover')) return
      tip.row = markRaw(row)
      tip.info = info
    } catch (_) { /* a stale hover just shows nothing */ }
  }, 350)
}

export function scheduleHide() {
  ++tipToken
  clearTimeout(tipTimer)
  clearTimeout(hideTimer)
  hideTimer = window.setTimeout(hideTip, 800)
}

export function keepTip() {
  ++tipToken
  clearTimeout(tipTimer)
  clearTimeout(hideTimer)
}

export function hideTip() {
  keepTip()
  tip.info = null
  tip.row = null
}
