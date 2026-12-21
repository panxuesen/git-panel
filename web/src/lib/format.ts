import type { FileEntry } from './types'

export const baseName = (path: string) => path.split(/[\\/]/).at(-1) || ''

export function relative(iso: string | number) {
  const sec = (Date.now() - +new Date(iso)) / 1000
  if (sec < 60) return '刚刚'
  const steps: [number, string][] = [[60, '分钟'], [3600, '小时'], [86400, '天'], [2592000, '个月'], [31536000, '年']]
  for (let i = steps.length - 1; i >= 0; i--) {
    if (sec >= steps[i][0]) return Math.floor(sec / steps[i][0]) + ' ' + steps[i][1] + '前'
  }
  return ''
}

export function absolute(iso: string | number) {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function shortDate(iso: string) {
  if (!iso) return ''
  return relative(iso) || absolute(iso)
}

// Commit graph date. The server sends local time as "YYYY-MM-DD HH:MM".
// Today: "14:05", this year: "12-03 14:05", older: "2025-12-03". Full value is in the tooltip.
export function graphDate(text: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(text || '')
  if (!m) return text || ''
  const now = new Date(), p = (n: number) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
  if (`${m[1]}-${m[2]}-${m[3]}` === today) return m[4]
  if (+m[1] === now.getFullYear()) return `${m[2]}-${m[3]} ${m[4]}`
  return `${m[1]}-${m[2]}-${m[3]}`
}

export interface Badge { text: string; warn?: boolean }
export function trackBadges(track: string): Badge[] {
  if (!track || track === 'gone') return track === 'gone' ? [{ text: '远端已删除', warn: true }] : []
  return track.replace('ahead ', '↑').replace('behind ', '↓').split(', ').map(text => ({ text, warn: text.startsWith('↓') }))
}

export const CONFLICT = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])
export const isConflict = (f: FileEntry) => CONFLICT.has(f.code)
export const hasStaged = (f: FileEntry) => !isConflict(f) && f.code[0] !== ' ' && f.code[0] !== '?'
export const hasUnstaged = (f: FileEntry) => !isConflict(f) && f.code[1] !== ' '
export function letter(f: FileEntry, staged: boolean) {
  if (isConflict(f)) return 'X'
  if (f.code === '??') return 'U'
  return f.code[staged ? 0 : 1]
}

// File name, its folder (or "old →" for a rename) and the full path for the tooltip.
export function splitPath(path: string, old?: string) {
  const clean = path.replace(/\/$/, '')
  const cut = clean.lastIndexOf('/')
  return {
    name: cut < 0 ? clean : clean.slice(cut + 1),
    dir: old ? old + ' →' : cut < 0 ? '' : clean.slice(0, cut),
    title: old ? old + ' → ' + path : path,
  }
}
