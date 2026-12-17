// Some hosts (sandboxed or data: pages) throw on localStorage / sessionStorage access. Fall back to an
// in-memory store so the rest of the page still runs instead of stopping here.
interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

function safeStorage(kind: 'localStorage' | 'sessionStorage'): Store {
  try {
    const s = window[kind]
    s.getItem('')
    return s
  } catch (_) {
    const m = new Map<string, string>()
    return {
      getItem: k => (m.has(k) ? m.get(k)! : null),
      setItem: (k, v) => { m.set(k, String(v)) },
      removeItem: k => { m.delete(k) },
    }
  }
}

export const prefs = safeStorage('localStorage')
export const sessionPrefs = safeStorage('sessionStorage')

export function readJson<T>(key: string, fallback: T): T {
  try { return JSON.parse(prefs.getItem(key) || '') ?? fallback } catch (_) { return fallback }
}
