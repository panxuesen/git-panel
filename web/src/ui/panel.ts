// Collapsible panels; the open/closed state is remembered per panel.
import { computed } from 'vue'
import { app, savePanels } from '../store'

// A panel with defaultOpen = false starts closed until the user opens it once.
export function usePanel(id: string, defaultOpen = true) {
  const open = computed(() => app.panels[id] ?? defaultOpen)
  const toggle = () => { app.panels[id] = !open.value; savePanels() }
  return { open, toggle }
}
