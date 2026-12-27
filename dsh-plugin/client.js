/* Tells Git Panel (127.0.0.1:4368) which DSH session is selected, immediately.

   DSH stores the selection in localStorage, but Chromium only flushes localStorage to
   its LevelDB file about five seconds after a change. Reading localStorage in the
   renderer is synchronous, so polling it here and reporting changes to Git Panel makes
   project switches follow at once instead of after the flush delay. */
window.__ModuleLoader__.load({
  id: '@local/git-panel-link',
  factory() {
    const KEY = 'dsh.sessions.current'
    const API = 'http://127.0.0.1:4368/api'

    return {
      apply(ctx) {
        let sent = null, sending = false
        const selected = () => {
          try {
            const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
            return typeof saved.sessionId === 'string' ? saved.sessionId : null
          } catch (_) {
            return null
          }
        }
        const report = () => {
          const session = selected()
          if (!session || session === sent || sending) return
          sending = true
          fetch(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Local-Git-Panel': '1' },
            body: JSON.stringify({ op: 'dsh_current', session }),
            signal: AbortSignal.timeout(5000),
          }).then(response => {
            if (response.ok) sent = session
            else sent = null
          }).catch(() => { sent = null }).finally(() => { sending = false })
        }

        ctx.effect(() => {
          const timer = setInterval(report, 100)
          report()
          return () => clearInterval(timer)
        })
      },
    }
  },
})
