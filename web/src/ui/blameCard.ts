// State and timers for the line blame card (see BlameCard.vue).
import { markRaw, reactive } from 'vue'

export const blameCard = reactive({ info: null as any, anchor: null as HTMLElement | null })

let showTimer = 0, hideTimer = 0

export function scheduleBlameShow(anchor: HTMLElement, info: any) {
  clearTimeout(hideTimer); clearTimeout(showTimer)
  // Already open for this tag: nothing to wait for.
  if (blameCard.anchor === anchor) return
  showTimer = window.setTimeout(() => {
    if (!anchor.isConnected) return
    blameCard.anchor = markRaw(anchor)
    blameCard.info = info
  }, blameCard.info ? 0 : 150)
}

export function scheduleBlameHide() {
  clearTimeout(showTimer)
  hideTimer = window.setTimeout(hideBlame, 160)
}

export function keepBlame() { clearTimeout(hideTimer) }

export function hideBlame() {
  clearTimeout(showTimer); clearTimeout(hideTimer)
  blameCard.info = null
  blameCard.anchor = null
}
