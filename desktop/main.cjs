const { app, BrowserWindow, ipcMain, shell } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const startupFile = path.join(__dirname, 'startup.html')
let window = null
let child = null
let serviceUrl = ''
const initialSteps = () => [
  ['git', 'Git 2.38+'], ['python', 'Python 3.9+'], ['node', 'Node.js / npm'],
  ['dependencies', '前端依赖（node_modules）'], ['helper', '系统辅助程序'],
  ['frontend', '前端页面'], ['service', '本地服务'],
].map(([id, label]) => ({ id, label, status: 'pending', progress: 0, detail: '等待检测' }))
let state = { phase: 'starting', message: '正在检查运行环境…', log: '', progress: 0, steps: initialSteps() }
let logFile = ''
let closing = false

function publish(update) {
  state = { ...state, ...update }
  if (window && !window.isDestroyed()) window.webContents.send('startup:state', state)
}

function publishStep(step) {
  const exists = state.steps.some(item => item.id === step.id)
  const steps = exists
    ? state.steps.map(item => item.id === step.id ? { ...item, ...step } : item)
    : [...state.steps, { status: 'pending', progress: 0, detail: '', ...step }]
  const visible = steps.filter(item => item.status !== 'skipped')
  const progress = visible.length ? Math.round(visible.reduce((sum, item) => sum + item.progress, 0) / visible.length) : 100
  const current = steps.find(item => item.id === step.id)
  publish({ steps, progress, message: current?.detail ? `${current.label}：${current.detail}` : `正在处理 ${current?.label || '运行环境'}…` })
}

function appendLog(chunk) {
  const text = String(chunk)
  try { if (logFile) fs.appendFileSync(logFile, text, 'utf8') } catch {}
  publish({ log: (state.log + text).slice(-50000) })
}

// The packaged application can be located in Applications, on a read-only
// disk, or under Program Files. Run the backend from a per-user writable copy.
function syncRuntime(source, destination) {
  fs.mkdirSync(destination, { recursive: true })
  const items = fs.readdirSync(source, { withFileTypes: true })
  // Copy assets before index.html, and the server last, so an already-running
  // backend's hot-reload watcher sees the complete new build.
  const priority = name => name === 'server.py' ? 2 : name === 'index.html' ? 1 : 0
  items.sort((a, b) => priority(a.name) - priority(b.name))
  for (const item of items) {
    const from = path.join(source, item.name)
    const to = path.join(destination, item.name)
    if (item.isDirectory()) {
      syncRuntime(from, to)
      continue
    }
    if (!item.isFile()) continue
    const content = fs.readFileSync(from)
    if (fs.existsSync(to) && fs.readFileSync(to).equals(content)) continue
    const temporary = to + '.incoming'
    fs.writeFileSync(temporary, content, { mode: fs.statSync(from).mode })
    fs.renameSync(temporary, to)
    const info = fs.statSync(from)
    if (process.platform !== 'win32') fs.chmodSync(to, info.mode)
    fs.utimesSync(to, info.atime, info.mtime)
  }
}

function backendRoot() {
  if (!app.isPackaged) return path.resolve(__dirname, '..')
  const bundled = path.join(process.resourcesPath, 'git-panel-runtime')
  const destination = path.join(app.getPath('userData'), 'backend')
  syncRuntime(bundled, destination)
  return destination
}

function startupSender(event) {
  try { return fileURLToPath(event.senderFrame.url) === startupFile }
  catch { return false }
}

function externalLink(url) {
  try {
    const address = new URL(url)
    if (address.protocol === 'https:' || address.protocol === 'http:') {
      void shell.openExternal(address.href).catch(() => {})
    }
  } catch {}
}

function showFailure(message) {
  const running = state.steps.find(item => item.status === 'running')
  if (running) publishStep({ id: running.id, status: 'error', detail: '失败' })
  publish({ phase: 'error', message })
  if (window && !window.isDestroyed() && window.webContents.getURL().startsWith('http:')) {
    void window.loadFile(startupFile)
  }
}

function startBackend() {
  if (child || closing) return
  serviceUrl = ''
  publish({ phase: 'starting', message: '正在检查 Git、Python 及运行环境…', log: '', progress: 0, steps: initialSteps() })
  let root
  try {
    root = backendRoot()
    const logDir = path.join(app.getPath('userData'), 'logs')
    fs.mkdirSync(logDir, { recursive: true })
    logFile = path.join(logDir, 'startup.log')
    fs.writeFileSync(logFile, '', 'utf8')
  } catch (error) {
    showFailure('应用运行文件准备失败：' + error.message)
    return
  }

  const windows = process.platform === 'win32'
  if (!windows && process.platform !== 'darwin') {
    showFailure('目前桌面应用支持 macOS 和 Windows。')
    return
  }
  const command = windows ? 'powershell.exe' : '/bin/bash'
  const args = windows
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'setup.ps1'), '-Desktop']
    : [path.join(root, 'setup.sh'), '--desktop']
  let readyUrl = ''
  let pending = ''
  try {
    child = spawn(command, args, {
      cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1',
        GIT_PANEL_PACKAGED: app.isPackaged ? '1' : '0' },
    })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', data => {
      appendLog(data)
      pending += data
      const lines = pending.split(/\r?\n/)
      pending = lines.pop()
      for (const line of lines) {
        const progressMatch = /^GIT_PANEL_PROGRESS (\{.*\})\s*$/.exec(line)
        if (progressMatch) {
          try {
            const update = JSON.parse(progressMatch[1])
            if (update && typeof update.id === 'string' && Number.isFinite(update.progress)) {
              publishStep({ ...update, progress: Math.max(0, Math.min(100, update.progress)) })
            }
          } catch {}
          continue
        }
        const match = /^GIT_PANEL_READY (http:\/\/127\.0\.0\.1:(\d+)\/)\s*$/.exec(line)
        if (match && Number(match[2]) > 0 && Number(match[2]) <= 65535) readyUrl = match[1]
      }
    })
    child.stderr.on('data', appendLog)
    child.on('error', error => {
      child = null
      showFailure('无法启动环境检测程序：' + error.message)
    })
    child.on('close', async code => {
      child = null
      if (closing) return
      if (code !== 0 || !readyUrl) {
        showFailure('环境检测或启动未完成，请根据下方日志处理后重试。')
        return
      }
      serviceUrl = readyUrl
      publish({ phase: 'ready', progress: 100, message: '启动完成，正在打开 Git 工作台…' })
      try {
        if (!window || window.isDestroyed()) return
        await window.loadURL(serviceUrl)
      } catch (error) {
        showFailure('无法打开 Git 工作台：' + error.message)
      }
    })
  } catch (error) {
    child = null
    showFailure('无法启动环境检测程序：' + error.message)
  }
}

function createWindow() {
  window = new BrowserWindow({
    width: 1340, height: 900, minWidth: 440, minHeight: 400,
    title: 'Git Panel', backgroundColor: '#111517',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    externalLink(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (serviceUrl && new URL(url).origin === new URL(serviceUrl).origin) return
    event.preventDefault()
    externalLink(url)
  })
  window.on('closed', () => { window = null })
  void window.loadFile(startupFile).then(startBackend).catch(error => showFailure(error.message))
}

ipcMain.handle('startup:get-state', event => startupSender(event) ? state : null)
ipcMain.on('startup:retry', event => { if (startupSender(event)) startBackend() })
ipcMain.on('startup:open-log', event => {
  if (startupSender(event) && logFile) void shell.showItemInFolder(logFile)
})

app.setName('Git Panel')
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })
  app.whenReady().then(createWindow)
  app.on('activate', () => { if (!window) createWindow() })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    closing = true
    // A healthy server stays available for Claude/Codex and the next app launch.
    // Cancel only the environment-check subprocess when the user quits during setup.
    if (child && !child.killed) child.kill()
  })
}
