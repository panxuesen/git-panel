import { addCollection } from '@iconify/vue'
import { vscodeIcons } from './vscodeIcons'

addCollection(vscodeIcons)

const AVAILABLE = new Set(Object.keys(vscodeIcons.icons))

const FILE_ICONS: Record<string, string> = {
  ts: 'file-type-typescript',
  js: 'file-type-js',
  vue: 'file-type-vue',
  svelte: 'file-type-svelte',
  html: 'file-type-html',
  xml: 'file-type-xml',
  css: 'file-type-css',
  scss: 'file-type-scss',
  less: 'file-type-less',
  json: 'file-type-json',
  markdown: 'file-type-markdown',
  mdx: 'file-type-mdx',
  python: 'file-type-python',
  java: 'file-type-java',
  kt: 'file-type-kotlin',
  kts: 'file-type-kotlin',
  cs: 'file-type-csharp',
  go: 'file-type-go',
  rs: 'file-type-rust',
  swift: 'file-type-swift',
  php: 'file-type-php',
  rb: 'file-type-ruby',
  image: 'file-type-image',
  yaml: 'file-type-yaml',
  toml: 'file-type-toml',
  ini: 'file-type-ini',
  config: 'file-type-config',
  terminal: 'file-type-shell',
  bat: 'file-type-bat',
  powershell: 'file-type-powershell',
  archive: 'file-type-zip',
  pdf: 'file-type-pdf',
  database: 'file-type-sql',
  video: 'file-type-video',
  audio: 'file-type-audio',
  font: 'file-type-font',
  text: 'file-type-text',
  log: 'file-type-log',
  csv: 'file-type-csv',
  dockerfile: 'file-type-docker',
  makefile: 'file-type-config',
  license: 'file-type-license',
  readme: 'file-type-readme',
  gitignore: 'file-type-git',
  gitattributes: 'file-type-git',
  env: 'file-type-dotenv',
  file: 'default-file',
}

const FOLDER_ICONS: Record<string, string> = {
  src: 'folder-type-src',
  docs: 'folder-type-docs', doc: 'folder-type-docs',
  test: 'folder-type-test', tests: 'folder-type-test', __tests__: 'folder-type-test', spec: 'folder-type-test', specs: 'folder-type-test',
  node_modules: 'folder-type-node',
  dist: 'folder-type-dist', build: 'folder-type-dist', out: 'folder-type-dist',
  public: 'folder-type-public', static: 'folder-type-public',
  api: 'folder-type-api',
  style: 'folder-type-style', styles: 'folder-type-style',
  css: 'folder-type-css', scss: 'folder-type-sass', sass: 'folder-type-sass', less: 'folder-type-less',
  '.git': 'folder-type-git', '.github': 'folder-type-github',
  config: 'folder-type-config', configs: 'folder-type-config', conf: 'folder-type-config',
  components: 'folder-type-component', component: 'folder-type-component',
  frontend: 'folder-type-frontend',
  server: 'folder-type-server', backend: 'folder-type-server',
  client: 'folder-type-client',
  common: 'folder-type-common', shared: 'folder-type-common',
  helper: 'folder-type-helper', helpers: 'folder-type-helper', utils: 'folder-type-helper', util: 'folder-type-helper',
  hook: 'folder-type-hook', hooks: 'folder-type-hook',
  log: 'folder-type-log', logs: 'folder-type-log',
  image: 'folder-type-images', images: 'folder-type-images', img: 'folder-type-images',
  asset: 'folder-type-asset', assets: 'folder-type-asset',
  font: 'folder-type-fonts', fonts: 'folder-type-fonts',
  video: 'folder-type-video', videos: 'folder-type-video',
  audio: 'folder-type-audio', audios: 'folder-type-audio',
  db: 'folder-type-db', database: 'folder-type-db',
  env: 'folder-type-environments', environments: 'folder-type-environments', devenv: 'folder-type-devenv',
  '.claude': 'folder-type-claude', '.agents': 'folder-type-agents', '.cursor': 'folder-type-cursor',
  script: 'folder-type-script', scripts: 'folder-type-script',
  tools: 'folder-type-tools', tool: 'folder-type-tools',
  middleware: 'folder-type-middleware', middlewares: 'folder-type-middleware',
  typings: 'folder-type-typings', types: 'folder-type-typings', '@types': 'folder-type-typings',
  mock: 'folder-type-mock', mocks: 'folder-type-mock', __mocks__: 'folder-type-mock',
  coverage: 'folder-type-coverage',
  temp: 'folder-type-temp', tmp: 'folder-type-temp',
  lib: 'folder-type-library', libs: 'folder-type-library', library: 'folder-type-library',
  plugin: 'folder-type-plugin', plugins: 'folder-type-plugin',
  theme: 'folder-type-theme', themes: 'folder-type-theme',
  locale: 'folder-type-locale', locales: 'folder-type-locale', i18n: 'folder-type-locale',
  docker: 'folder-type-docker',
  k8s: 'folder-type-kubernetes', kubernetes: 'folder-type-kubernetes',
  aws: 'folder-type-aws', azure: 'folder-type-azure', gcp: 'folder-type-gcp',
  supabase: 'folder-type-supabase', prisma: 'folder-type-prisma', graphql: 'folder-type-graphql',
  proto: 'folder-type-protobuf', protobuf: 'folder-type-protobuf',
  json: 'folder-type-json',
  private: 'folder-type-private',
  certificates: 'folder-type-certificate', certs: 'folder-type-certificate',
  controller: 'folder-type-controller', controllers: 'folder-type-controller',
  service: 'folder-type-services', services: 'folder-type-services',
  schema: 'folder-type-schema', schemas: 'folder-type-schema',
  interface: 'folder-type-interfaces', interfaces: 'folder-type-interfaces',
  package: 'folder-type-package', packages: 'folder-type-package',
}

function fileType(name: string): string {
  const lower = name.toLowerCase()
  const base = lower.split('/').at(-1) || lower
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile'
  if (base === 'makefile' || base === 'gnumakefile') return 'makefile'
  if (base === 'license' || base === 'licence' || base.startsWith('license.')) return 'license'
  if (base === 'readme' || base.startsWith('readme.')) return 'readme'
  if (base === '.gitignore') return 'gitignore'
  if (base === '.gitattributes') return 'gitattributes'
  if (base === '.env' || base.startsWith('.env.')) return 'env'
  const ext = base.includes('.') ? base.split('.').at(-1)! : ''
  if (['ts', 'tsx'].includes(ext)) return 'ts'
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'js'
  if (ext === 'vue') return 'vue'
  if (ext === 'svelte') return 'svelte'
  if (['html', 'htm'].includes(ext)) return 'html'
  if (ext === 'xml') return 'xml'
  if (ext === 'css') return 'css'
  if (['scss', 'sass'].includes(ext)) return 'scss'
  if (ext === 'less') return 'less'
  if (['json', 'jsonc'].includes(ext)) return 'json'
  if (ext === 'md') return 'markdown'
  if (ext === 'mdx') return 'mdx'
  if (['py', 'pyw'].includes(ext)) return 'python'
  if (ext === 'java') return 'java'
  if (['kt', 'kts'].includes(ext)) return ext
  if (ext === 'cs') return 'cs'
  if (ext === 'go') return 'go'
  if (ext === 'rs') return 'rs'
  if (ext === 'swift') return 'swift'
  if (ext === 'php') return 'php'
  if (ext === 'rb') return 'rb'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'tiff', 'tif', 'avif'].includes(ext)) return 'image'
  if (['yml', 'yaml'].includes(ext)) return 'yaml'
  if (ext === 'toml') return 'toml'
  if (ext === 'ini') return 'ini'
  if (['conf', 'cfg', 'properties', 'lock'].includes(ext)) return 'config'
  if (['sh', 'bash', 'zsh', 'fish'].includes(ext)) return 'terminal'
  if (['bat', 'cmd'].includes(ext)) return 'bat'
  if (['ps1', 'psm1', 'psd1'].includes(ext)) return 'powershell'
  if (['zip', 'gz', 'tar', '7z', 'rar', 'bz2', 'xz'].includes(ext)) return 'archive'
  if (ext === 'pdf') return 'pdf'
  if (['sql', 'db', 'sqlite'].includes(ext)) return 'database'
  if (['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v'].includes(ext)) return 'video'
  if (['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'].includes(ext)) return 'audio'
  if (['ttf', 'otf', 'woff', 'woff2'].includes(ext)) return 'font'
  if (ext === 'log') return 'log'
  if (['csv', 'tsv'].includes(ext)) return 'csv'
  if (ext === 'txt') return 'text'
  return 'file'
}

export function fileIcon(name: string, kind: 'dir' | 'file', open = false): string {
  if (kind === 'dir') {
    const base = FOLDER_ICONS[name.toLowerCase()] || 'default-folder'
    const icon = open ? base + '-opened' : base
    return 'vscode-icons:' + (AVAILABLE.has(icon) ? icon : open ? 'default-folder-opened' : 'default-folder')
  }
  const icon = FILE_ICONS[fileType(name)] || 'default-file'
  return 'vscode-icons:' + (AVAILABLE.has(icon) ? icon : 'default-file')
}
