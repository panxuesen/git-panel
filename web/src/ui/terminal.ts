import { reactive } from 'vue'
import { prefs } from '../lib/storage'
import { app, savePanels } from '../store'

const ownerKey = 'gp-terminal-owner'
const savedOwner = prefs.getItem(ownerKey) || ''
const owner = /^[a-f0-9]{32}$/.test(savedOwner) ? savedOwner : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
prefs.setItem(ownerKey, owner)
export { owner }

export const terminalRequest = reactive({ seq: 0, repo: '', directory: '' })
export function openTerminal(repo: string, directory = '') {
  app.panels.terminal = true
  savePanels()
  Object.assign(terminalRequest, { repo, directory, seq: terminalRequest.seq + 1 })
}
