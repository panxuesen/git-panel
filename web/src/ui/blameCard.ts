// State for the line blame card (see BlameCard.vue). The card opens when the blame
// description is clicked and closes on a second click, an outside click, Esc or scroll.
import { markRaw, reactive } from 'vue'

export const blameCard = reactive({ info: null as any, anchor: null as HTMLElement | null })

export function showBlame(anchor: HTMLElement, info: any) {
  blameCard.anchor = markRaw(anchor)
  blameCard.info = info
}

export function toggleBlame(anchor: HTMLElement, info: any) {
  if (blameCard.anchor === anchor && blameCard.info) hideBlame()
  else showBlame(anchor, info)
}

export function hideBlame() {
  blameCard.info = null
  blameCard.anchor = null
}
