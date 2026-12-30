export type SavedCommand = { name: string; command: string }
export type RecentStore = Record<string, string[]>

export const MAX_RECENT = 20
const MAX_COMMAND_LENGTH = 500
const MAX_BUFFER_LENGTH = 2000
const EDIT_FINALS = new Set(['A', 'B', 'C', 'D', 'F', 'H', 'G', '~'])

export class CommandTracker {
  private buffer = ''
  private edited = false
  private skipLF = false
  private mode: '' | 'esc' | 'csi' | 'ss3' | 'string' | 'string-esc' | 'charset' = ''
  private params = ''

  feed(text: string): string[] {
    const commands: string[] = []
    for (const char of text) {
      const command = this.step(char)
      if (command) commands.push(command)
    }
    return commands
  }

  private step(char: string): string | null {
    if (this.mode === 'csi') {
      if (char >= '@' && char <= '~') {
        if (EDIT_FINALS.has(char) && this.params !== '200' && this.params !== '201') this.edited = true
        this.mode = ''
        this.params = ''
      } else {
        this.params += char
      }
      return null
    }
    if (this.mode === 'ss3') {
      if (EDIT_FINALS.has(char)) this.edited = true
      this.mode = ''
      return null
    }
    if (this.mode === 'string') {
      if (char === '\x07') this.mode = ''
      else if (char === '\x1b') this.mode = 'string-esc'
      return null
    }
    if (this.mode === 'string-esc') {
      this.mode = char === '\\' ? '' : 'string'
      return null
    }
    if (this.mode === 'charset') {
      this.mode = ''
      return null
    }
    if (this.mode === 'esc') {
      this.mode = ''
      if (char === '[') this.mode = 'csi'
      else if (char === 'O') this.mode = 'ss3'
      else if (char === ']' || char === 'P' || char === 'X' || char === '^' || char === '_') this.mode = 'string'
      else if (char === '(' || char === ')' || char === '*' || char === '+') this.mode = 'charset'
      else if (char === 'b' || char === 'f' || char === 'd' || char === '\x7f' || char === '\x08') this.edited = true
      return null
    }
    if (char === '\x1b') {
      this.mode = 'esc'
      this.skipLF = false
      return null
    }
    if (char === '\r' || char === '\n') {
      if (char === '\n' && this.skipLF) {
        this.skipLF = false
        return null
      }
      this.skipLF = char === '\r'
      const line = this.buffer.trim()
      const tainted = this.edited
      this.buffer = ''
      this.edited = false
      if (tainted || !line || line.length > MAX_COMMAND_LENGTH) return null
      return line
    }
    this.skipLF = false
    if (char === '\x7f' || char === '\x08') {
      if (!this.edited) this.buffer = this.buffer.slice(0, -1)
      return null
    }
    if (char === '\x03') {
      this.buffer = ''
      this.edited = false
      return null
    }
    if (char === '\x15') {
      this.buffer = ''
      this.edited = false
      return null
    }
    if (char === '\x17') {
      if (!this.edited) this.buffer = this.buffer.replace(/\S+\s*$/, '')
      return null
    }
    if (char === '\x0c') return null
    const code = char.charCodeAt(0)
    if (code < 0x20) {
      this.edited = true
      return null
    }
    if (!this.edited && this.buffer.length < MAX_BUFFER_LENGTH) this.buffer += char
    return null
  }
}

export function rememberCommand(store: RecentStore, repo: string, command: string): boolean {
  const text = command.trim()
  if (!repo || !text || text.length > MAX_COMMAND_LENGTH) return false
  const list = (store[repo] || []).filter(item => item !== text)
  list.unshift(text)
  store[repo] = list.slice(0, MAX_RECENT)
  return true
}

export function forgetCommand(store: RecentStore, repo: string, command: string): boolean {
  const list = store[repo]
  if (!list) return false
  const next = list.filter(item => item !== command)
  if (next.length === list.length) return false
  if (next.length) store[repo] = next
  else delete store[repo]
  return true
}

export function recentOptions(saved: SavedCommand[], recent: string[]): { index: number; command: string }[] {
  const savedCommands = new Set(saved.map(item => item.command.trim()))
  return recent
    .map((command, index) => ({ index, command }))
    .filter(item => !savedCommands.has(item.command.trim()))
}
