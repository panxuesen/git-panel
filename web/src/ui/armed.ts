/* Two-click confirm on the button itself (push, discard, abort merge, ...): the first click
   arms it, a second click within 6 seconds runs the action. One button is armed at a time. */
import { reactive } from 'vue'

export const armed = reactive({ key: '' })
let timer = 0

export function isArmed(key: string) { return armed.key === key }

export function disarm() { clearTimeout(timer); armed.key = '' }

// Returns true when this click should run the action (the button was already armed).
export function armOrFire(key: string): boolean {
  if (armed.key === key) { disarm(); return true }
  clearTimeout(timer)
  armed.key = key
  timer = window.setTimeout(() => { armed.key = '' }, 6000)
  return false
}
