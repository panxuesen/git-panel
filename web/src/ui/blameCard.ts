// State and timers for the line blame card (see BlameCard.vue).
import { markRaw, reactive } from 'vue'

export const blameCard = reactive({ info: null as any, anchor: null as HTMLElement | null })

let showTimer = 0, hideTimer = 0
let pendingAnchor: HTMLElement | null = null

export function scheduleBlameShow(anchor: HTMLElement, info: any) {
  clearTimeout(hideTimer)
  // Movement within the same summary must not keep restarting the show delay.
  if (blameCard.anchor === anchor || pendingAnchor === anchor) return
  clearTimeout(showTimer)
  pendingAnchor = anchor
  showTimer = window.setTimeout(() => {
    pendingAnchor = null
    if (!anchor.isConnected || !anchor.matches(':hover')) return
    blameCard.anchor = markRaw(anchor)
    blameCard.info = info
  }, blameCard.info ? 0 : 150)
}

export function scheduleBlameHide() {
  clearTimeout(showTimer); clearTimeout(hideTimer)
  pendingAnchor = null
  hideTimer = window.setTimeout(hideBlame, 160)
}

export function keepBlame() { clearTimeout(hideTimer) }

export function hideBlame() {
  clearTimeout(showTimer); clearTimeout(hideTimer)
  pendingAnchor = null
  blameCard.info = null
  blameCard.anchor = null
}
