import { reactive } from 'vue'

// Modals are teleported outside the workbench so stacked dialogs can isolate focus.
export const modalStack = reactive<symbol[]>([])

export function updateModalIsolation() {
  const root = document.getElementById('app')
  if (root) root.inert = modalStack.length > 0
}
