const message = document.querySelector('#message')
const log = document.querySelector('#log')
const spinner = document.querySelector('#spinner')
const retry = document.querySelector('#retry')
const status = document.querySelector('.status')
const steps = document.querySelector('#steps')
const overallBar = document.querySelector('#overall-bar')
const progressLabel = document.querySelector('#progress-label')

function renderSteps(items = []) {
  steps.replaceChildren(...items.map(item => {
    const row = document.createElement('li')
    row.className = item.status
    const icon = document.createElement('span')
    icon.className = 'step-icon'
    icon.textContent = item.status === 'done' ? '✓' : item.status === 'skipped' ? '−' : item.status === 'error' ? '!' : ''
    const copy = document.createElement('div')
    const title = document.createElement('strong')
    title.textContent = item.label
    const detail = document.createElement('small')
    detail.textContent = item.detail
    const track = document.createElement('span')
    track.className = 'step-progress'
    const fill = document.createElement('i')
    fill.style.width = item.progress + '%'
    track.append(fill)
    copy.append(title, detail, track)
    row.append(icon, copy)
    return row
  }))
}

function render(state) {
  if (!state) return
  const atBottom = log.scrollHeight - log.scrollTop <= log.clientHeight + 24
  const progress = Math.max(0, Math.min(100, state.progress || 0))
  message.textContent = state.message
  progressLabel.textContent = progress + '%'
  overallBar.style.width = progress + '%'
  renderSteps(state.steps)
  log.textContent = state.log || '等待环境检测程序…'
  spinner.hidden = state.phase === 'error' || state.phase === 'ready'
  retry.hidden = state.phase !== 'error'
  status.classList.toggle('error', state.phase === 'error')
  if (atBottom) log.scrollTop = log.scrollHeight
}

window.gitPanelStartup.onState(render)
window.gitPanelStartup.getState().then(render)
retry.addEventListener('click', () => window.gitPanelStartup.retry())
document.querySelector('#open-log').addEventListener('click', () => window.gitPanelStartup.openLog())

const toggleLog = document.querySelector('#toggle-log')
toggleLog.addEventListener('click', () => {
  log.hidden = !log.hidden
  toggleLog.setAttribute('aria-expanded', String(!log.hidden))
})
