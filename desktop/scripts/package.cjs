const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')

const desktop = path.resolve(__dirname, '..')
const root = path.dirname(desktop)
const { values } = parseArgs({
  options: { platform: { type: 'string', default: process.platform }, arch: { type: 'string', default: process.arch } },
})
const { platform, arch } = values
const pkg = require('../package.json')
const tag = process.env.GITHUB_REF_NAME
if (tag && /^v\d+\.\d+\.\d+$/.test(tag) && tag.slice(1) !== pkg.version) {
  throw new Error(`发布标签 ${tag} 与 desktop/package.json 版本 ${pkg.version} 不一致`)
}
const staging = path.join(desktop, '.package-runtime', `${platform}-${arch}`)
const runtime = path.join(staging, 'git-panel-runtime')
const appSource = path.join(staging, 'app')
if (!['darwin', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) {
  throw new Error('支持 darwin/win32 与 arm64/x64 打包目标')
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) throw result.error || new Error(`${command} 执行失败（${result.status}）`)
}

async function build() {
  // The retired npm.taobao.org mirror returns 404 for recent Electron releases.
  // Keep any working explicit mirror, and fall back to the official release host.
  for (const key of Object.keys(process.env)) {
    if (/^((npm_config_|npm_package_config_)?electron_mirror)$/i.test(key)
        && /npm\.taobao\.org/i.test(process.env[key] || '')) {
      process.env[key] = 'https://github.com/electron/electron/releases/download/'
    }
  }
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  if (!fs.existsSync(path.join(root, 'web', 'node_modules'))) run(npm, ['ci'], path.join(root, 'web'))
  run(npm, ['run', 'build'], path.join(root, 'web'))
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(runtime, { recursive: true })
  fs.mkdirSync(appSource, { recursive: true })

  for (const name of ['LICENSE', 'server.py', 'terminal_sessions.py', 'terminal_bridge.py', 'setup_env.py', 'setup_node.py', 'setup.sh', 'setup.ps1', 'ensure-launch-entry.py', 'claude-session.swift']) {
    fs.copyFileSync(path.join(root, name), path.join(runtime, name))
  }
  const web = path.join(runtime, 'web')
  fs.mkdirSync(web)
  for (const name of ['dist', 'src', 'package.json', 'package-lock.json', 'index.html', 'vite.config.ts', 'tsconfig.json', '.npmrc']) {
    const from = path.join(root, 'web', name)
    if (fs.existsSync(from)) fs.cpSync(from, path.join(web, name), { recursive: true })
  }
  fs.cpSync(path.join(root, 'dsh-plugin'), path.join(runtime, 'dsh-plugin'), { recursive: true })
  // Build the helper for the packaged architecture, including macOS cross-builds.
  if (platform === 'darwin' && process.platform === 'darwin') {
    const swiftArch = arch === 'x64' ? 'x86_64' : 'arm64'
    run('swiftc', ['-O', '-target', `${swiftArch}-apple-macos12.0`,
      path.join(runtime, 'claude-session.swift'), '-o', path.join(runtime, 'claude-session')])
  }
  for (const name of ['package.json', 'main.cjs', 'preload.cjs', 'startup.html', 'startup.css', 'startup.js']) {
    fs.copyFileSync(path.join(desktop, name), path.join(appSource, name))
  }
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(appSource, 'LICENSE'))
  const { packager } = await import('@electron/packager')
  const output = await packager({
    dir: appSource,
    out: path.join(desktop, 'dist'),
    name: pkg.productName,
    appVersion: pkg.version,
    appBundleId: 'com.git-panel.desktop',
    electronVersion: pkg.devDependencies.electron,
    platform, arch,
    overwrite: true,
    prune: false,
    asar: true,
    extraResource: runtime,
    icon: path.join(desktop, 'assets', platform === 'darwin' ? 'icon.icns' : 'icon.ico'),
  })
  for (const location of output) {
    if (platform === 'darwin' && process.platform === 'darwin') {
      const bundle = path.join(location, pkg.productName + '.app')
      run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', bundle])
      run('codesign', ['--verify', '--deep', '--strict', bundle])
    }
    console.log('Desktop app:', location)
  }
}
build().catch(error => { console.error(error); process.exitCode = 1 })
