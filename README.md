# git-panel

本地 Git 工作台：一个运行在 `127.0.0.1:4368` 的网页面板，自动跟随 Claude 桌面端、Codex、DeepSeek Harness 或 WorkBuddy 当前会话所在的项目，在浏览器里完成常用 Git 操作。

## 功能

- 多仓库总览：全部检查更新、全部拉取、全部推送
- 最近打开：跟随 agent 时出现过的项目会自动记录，顶栏「最近打开」按钮可查看全部记录并切换回对应项目
- 文件和目录操作：在仓库列表或文件树中右键，可新建文件 / 文件夹、重命名、复制 / 剪切 / 粘贴（支持跨仓库）、删除到废纸篓，以及「在文件夹中打开」（macOS 访达 / Windows 资源管理器 / Linux 文件管理器）
- 文件图标与忽略文件：文件树使用 VS Code Icons（Iconify）图标集，按文件类型和文件夹名称显示彩色图标；被 Git 忽略的文件和目录暗色显示
- 项目导入：粘贴 wiki 链接或发布文案，按前端 / 后端 / 所有筛选，列出本地对应仓库和需求名，并切换到各自的 release 分支
- 更改列表、暂存 / 取消暂存 / 丢弃、提交、贮藏（储藏时可填写说明，可不填）、弹出
- 分支切换、编辑和删除本地/远端分支、拉取（快进或合并）、推送、远端设置。远端改名使用原子推送并更新本地跟踪设置，受默认分支及保护规则限制。
- 提交图、回滚、检出指定提交
- 仓库终端：从仓库按钮或目录右键打开真实 Shell，支持多会话、实时输入和输出、常用命令，以及终端卡片的拖拽、折叠和尺寸调整
- 合并冲突处理
- 一键"推送"：暂存全部改动，用 AI 生成中文提交信息，提交并推送
- 提交、推送、切换分支、回滚、合并、放弃更改和升级版本号等操作点击后直接执行；配置表单用于填写必需信息
- 初始化 Git 仓库并设置远端 origin
- 重新构建页面或修改后端代码后自动热更新；独立终端服务保留原有 Shell 和运行中的命令，后端重启后自动连接。终端服务自身的代码更新在该服务的会话全部关闭后生效
- 工作台卡片支持拖拽排序、上下组合，并可从任意列左右边缘继续拆分新列

## 开源协议

Git Panel 使用 [MIT License](LICENSE) 开源。你可以使用、复制、修改、合并、发布和分发本项目，但须在副本或主要部分中保留原版权声明和许可声明。本项目按“原样”提供，不附带任何明示或暗示担保。

项目使用的 Vue、Vite、Electron 等第三方组件各自遵循其原有协议；桌面发布包中的 Electron 许可证文件由打包工具一并保留。

## 桌面应用

Git Panel 提供独立的桌面窗口。打开 macOS 的 `Git Panel.app` 或 Windows 便携版目录中的 `Git Panel.exe` 后，应用会自动检测运行环境、补齐缺失依赖并启动本地服务。首次安装期间可以查看启动日志，安装失败时点击「重新检测并启动」。系统权限或安装窗口仍需按操作系统提示确认。

桌面应用内置已经构建好的前端，使用时无需安装 Node.js 或 npm。已运行的 Git Panel 服务会直接复用，默认端口被其他程序占用时自动选择可用端口；关闭桌面窗口后，服务可继续供 Claude/Codex/DeepSeek Harness/WorkBuddy 使用。

### 从源码打包

在项目根目录执行：

```bash
cd desktop
npm install
npm run package:mac
npm run package:windows
```

打包输出位于 `desktop/dist/`。macOS 默认使用当前机器架构，Windows 默认生成 x64 便携应用，整个输出目录需要一起分发。也可以执行 `npm run package -- --platform=darwin --arch=x64` 等命令指定打包架构。在开发环境运行 `npm start` 可打开桌面窗口，复用项目里的启动脚本。

### 发布 GitHub Release

只有桌面端版本号实际升级时，推送到 `master` 才会执行构建和发布。普通代码提交，以及只调整 `desktop/package.json` 或锁文件其他字段的提交，会跳过构建与发布。点击界面的「升级版本号」会更新 `desktop/package.json` 并同步 `desktop/package-lock.json`；提交并推送到 `master` 后，GitHub Actions 会自动创建同版本标签（例如 `v1.0.1`）。也可以手动设置这两个文件为相同版本并推送同版本标签：

```bash
git tag v1.0.1 && git push origin v1.0.1
```

GitHub Actions 会分别构建 macOS arm64、macOS x64 和 Windows x64 安装包，并在 [Releases](https://github.com/panxuesen/git-panel/releases) 创建对应版本。每个 Release 的更新日志由 GitHub 根据上一个版本标签到当前标签之间的提交和合并请求自动生成。标签版本与 `desktop/package.json` 不一致时，发布会停止，避免安装包与 Release 版本不一致。仓库需允许 GitHub Actions 使用 `contents: write` 权限；如果组织策略禁止写入，需由仓库管理员开放该权限。

## 首次安装

Git Panel 支持 macOS 和 Windows。首次克隆仓库后，直接双击项目根目录中对应系统的文件即可检测环境、初始化并启动服务：

- macOS：[Start-MacOS.command](Start-MacOS.command)
- Windows：[Start-Windows.cmd](Start-Windows.cmd)

如果安装或启动失败，窗口会保留错误信息。安装完成后可再次双击运行。

### 一键检测并初始化环境（命令行方式）

也可在项目根目录运行下列命令。

macOS（终端）：

```bash
./setup.sh --start
```

Windows（PowerShell）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Start
```

脚本会：

- 检测 Git、Python、Node.js 和 npm，只安装缺失或不兼容的工具。
- 如 Node.js 版本不满足构建要求，自动查找 PATH、nvm、fnm、Volta、mise、asdf、Homebrew 等已安装的兼容版本并临时切换；找不到时，从 Node.js 官网下载兼容的 LTS 发行包，校验 SHA-256 后缓存于 `~/.config/git-panel/node/`，无需修改全局 Node.js 版本。
- macOS 检测 Command Line Tools，按需编译 Swift 辅助程序；缺少工具时使用 Homebrew 或系统安装窗口。
- Windows 使用 winget 按需补齐工具，跳过 macOS 专用辅助程序。如果 winget 不可用，先安装 Microsoft Store 的 App Installer。
- 检查前端依赖，首次按锁文件安装，已有兼容依赖直接使用；随后构建网页。
- 检查 Git 提交人名称和邮箱，缺失时在页面中配置。
- 检查已有 AI 配置，首次运行可直接启动；默认使用当前 Agent，也可在页面配置自定义 API。
- 提示需要手动完成的辅助功能权限和远端认证。
- 并发启动时等待另一初始化完成；启动时检查 4368 端口，结束旧监听进程并确认释放后重新启动；如果是当前项目的 macOS LaunchAgent，则直接重启托管服务，避免自动拉起导致端口冲突。启动后自动验证本地 API。

脚本可重复执行。已可用的不同版本无需重新安装，现有 Git 和 AI 设置会保留。如果系统工具安装弹出窗口，完成后重新运行脚本即可。

仅初始化、不启动服务时，macOS 执行 `./setup.sh`，Windows 执行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1`。初始化默认自动执行，系统安装或权限授权窗口仍需按操作系统提示处理。

启动后打开 <http://127.0.0.1:4368/>。

### 运行依赖

| 依赖 | 要求与用途 |
| --- | --- |
| Git | 2.38+（合并冲突预检需要较新的 Git） |
| Python | 3.9+，运行后端；仅使用标准库，无需 pip 安装第三方包 |
| Node.js / npm | Node.js 20.19.0 至 20.x 最新版，或 22.12+，构建前端 |
| macOS Command Line Tools / Swift | macOS 自动跟随 Claude / Codex / DeepSeek Harness / WorkBuddy 当前会话时使用 |
| Agent 或自定义 AI API | 生成提交说明时使用，默认跟随当前 Agent；自定义免密接口可留空 Key |

无需安装 Kiro Proxy、Docker、MySQL 或 Redis。

### 手动安装和启动

macOS 如需自动跟随当前会话，先安装系统命令行工具（已有可跳过）并编译辅助程序：

```bash
xcode-select --install
swiftc -O claude-session.swift -o claude-session
```

macOS / Windows 均需要从项目根目录安装和构建前端：

```bash
cd web
npm ci
npm run build
cd ..
```

构建产物在 `web/dist`，由 `server.py` 直接提供；重新构建后已打开的页面会自动刷新。

macOS 启动：

```bash
python3 server.py --port 4368
```

Windows 启动：

```powershell
py -3 server.py --port 4368
```

若使用的 Python 安装提供 `python` 而非 `py` 命令，也可执行 `python server.py --port 4368`。Windows 终端需要 `pywinpty`，初始化脚本会尝试自动安装；手动安装可执行 `py -3 -m pip install pywinpty`。

### 首次配置

- **macOS 辅助功能权限**：在“系统设置 → 隐私与安全性 → 辅助功能”中允许运行服务的程序访问，用于读取当前会话。Windows 暂不支持 macOS 专用的会话自动识别程序；自动模式没有可跟随的桌面项目时会显示本机克隆目录，也可选择“自定义扫描范围”并通过 `--root` 指定扫描目录。
- **Git 提交身份**：使用已有设置，也可在页面设置仓库提交人。若需要全局配置，执行 `git config --global user.name "你的名字"` 和 `git config --global user.email "你的邮箱"`。
- **远端仓库认证**：使用现有 SSH Key 或 HTTPS 凭据。若尚未配置，请通过 Git Credential Manager、SSH Key 或托管平台要求的访问令牌完成认证。
- **AI 提交说明**：默认使用当前 Agent 的独立命令行请求（Codex、Claude Code 或 DeepSeek Harness headless），复用其配置与认证。Claude 桌面端使用第三方兼容网关时，会读取当前生效的网关及模型配置；官方模式或独立 Claude Code 则使用命令行已有认证与模型设置。Codex 沿用当前线程的模型及提供方和用户的 CLI 配置；DeepSeek Harness 沿用桌面端的模型、第三方提供方路由与共享凭据。Claude 第三方兼容网关使用同一模型的非流式请求生成提交说明。未识别到 Agent 或调用失败时会提示错误。也可在顶栏“API 配置”切换为自定义 API。推荐 [Groq GPT-OSS-120B，申请 API Key](https://console.groq.com/keys)。接口类型为 OpenAI 兼容，Base URL 为 `https://api.groq.com/openai/v1`，模型 ID 为 `openai/gpt-oss-120b`。在顶栏“API 配置”输入 Key，测试连接并保存。配置保存在用户目录 `~/.config/git-panel/ai.json`，生成时暂存的 Git diff 会发送给所选模型服务。也可配置其他 OpenAI 或 Anthropic 兼容服务。
- **最近打开**：在「跟随 agent」模式下，面板显示过的项目会自动记录到顶栏的「最近打开」按钮（保存在浏览器本地，最新的在最前）。点击按钮打开浮层，可搜索、点击切换到该项目查看，或点「移除」从记录中删除；切换查看不会改变 agent 当前所在的项目，在范围下拉里重新选择「跟随 agent」即可恢复跟随。
- **项目导入**：先在顶栏范围下拉中选「自定义扫描范围」并设置扫描范围，再选「跟随项目」，粘贴 wiki（Confluence）链接或含「前端服务 / 后端服务 / release分支」的文字。按目录名匹配本地仓库，匹配不到时使用远端地址中的仓库名，仍匹配不到时忽略服务名的 `pc-` 前缀（如 `pc-admin-data-screen` 对应本地目录 `admin-data-screen`）；有未提交改动的仓库会先自动储藏（`git stash`，可在提交面板的「弹出」里恢复）再切换，切换失败时自动还原。每次导入的需求保存在顶栏的「需求」下拉里：点击可切换到该需求并把仓库切到它对应的 release 分支；链接导入的需求可点「更新」按原链接重新获取最新的项目和 release 分支（需求中途可能新增服务），也可点「编辑」手动修改 wiki 链接或发布文案后保存更新，更新结果会列出新增/移除的服务和分支变更。wiki 需要登录时可点「网页授权」：直接读取本机浏览器（Chrome / Edge / Brave / Chromium / Vivaldi / Firefox）中该 wiki 的已登录会话，未登录时会打开 wiki 登录页、登录后自动完成（macOS 首次会询问一次钥匙串权限）；也可在「账号密码授权」中填写用户名和密码（Confluence 6.x 通过登录表单换取会话 Cookie，过期后自动重新登录）或 Confluence 7.9+ 的个人访问令牌。登录信息和会话以明文保存在本机 `~/.config/git-panel/wiki.json`，仅发送给同一 wiki 地址。
- **Claude Code 入口**：首次启动服务时，如果检测到 Claude Code 已安装，会自动注册 SessionStart 钩子，便于在桌面端打开 Git Panel。
- **DeepSeek Harness（DSH）**：项目来源选「DeepSeek Harness」即可跟随当前 DSH 会话的项目；macOS 上保持「自动识别」并把 DSH 切到前台也会自动跟随。会话与项目从 `$DSH_HOME`（默认 `~/.dsh`）读取。服务启动时还会自动在已安装的 DSH profile 中启用随项目附带的联动插件，无需手动安装。
- **WorkBuddy**：项目来源选「WorkBuddy」即可跟随当前 WorkBuddy 会话的项目；macOS 上保持「自动识别」并把 WorkBuddy 切到前台也会自动跟随。会话与项目从 WorkBuddy 的本地数据库读取（`$WORKBUDDY_HOME/workbuddy.db`，默认 `~/.workbuddy-ai`，兼容 `~/.workbuddy`）；当前显示的是哪个会话优先从 WorkBuddy daemon 自己的日志（`logs/daemon.log`）中切换会话时立即写入的 `foreground session changed` 一行按增量读取（只读新增部分），**切换会话后立即跟随，不需要先发消息**；日志读不到时再退回窗口 sessionStorage（`app/session/Session Storage` 里的 `daemon-recovery-conversation`，Chromium 写盘较慢），仍读不到则退回正在运行、其次是最近活跃的会话。
- **Agent 目录自动忽略**：仓库被列出时会自动把 `.claude/`、`.codex/`、`.dsh/`、`.workbuddy/`、`.workbuddy-ai/` 写入该仓库的 `.git/info/exclude`，Agent 在项目里生成的这些本地目录不会出现在 git status 里，也不会被提交；不改动 `.gitignore` 和已跟踪文件。

常用参数：

| 参数 | 说明 |
| --- | --- |
| `--port` | 监听端口，默认 `4368` |
| `--root` | 扫描仓库的目录，可重复；默认不扫描任何目录；自定义扫描范围模式可通过「设置扫描范围」选择目录，点击「刷新」重新扫描 |
| `--no-claude-hook` | 不在 Claude Code 设置里注册 SessionStart 钩子 |
| `--no-dsh-plugin` | 不自动在 DeepSeek Harness profile 中启用 Git Panel 联动插件 |
| `--no-reload` | 关闭热更新 |

如需开机自启，可以写一个 LaunchAgent（`~/Library/LaunchAgents/com.git-panel.server.plist`），用 `/usr/bin/python3` 运行 `server.py`，日志输出到 `logs/git-panel.log`。

## 在 Claude 桌面端里打开

服务启动时会把 `ensure-launch-entry.py` 注册为 Claude Code 的 SessionStart 钩子。每次会话开始，它会往项目的 `.claude/launch.json` 里加一条"Git 工作台"入口（指向 `http://127.0.0.1:4368`），这样在 Claude 桌面端的预览面板里就能直接打开面板。已有的入口不会被修改。

## 在 DeepSeek Harness 中打开

在浏览器中打开 <http://127.0.0.1:4368/>，将项目来源切换为「DeepSeek Harness」即可跟随当前 DSH 会话所在的项目。面板读取 `~/.dsh/storages/workspace.json`、会话投影缓存和 DSH 桌面端的当前会话选择；当前会话没有记录项目时，会退回最近活跃的会话。macOS 的「自动识别」也会在 DSH 窗口处于前台时选择它。

DSH 把当前会话选择保存在页面 localStorage 里，而 Chromium 约 5 秒后才会把它写入磁盘，所以直接读磁盘会在切换会话时慢几秒。项目附带了一个 DSH 客户端插件 [`dsh-plugin/`](dsh-plugin/)。服务启动时会自动检测 DeepSeek Harness：扫描 `$DSH_HOME/profiles`（默认 `~/.dsh/profiles`）中包含 `@deepseek-ai/dsh-web-app` 的 profile，把 `@local/git-panel-link` 加入其 `package.json` 的 `dependencies` 和 `dsh.profile.bundles`，并在该 profile 的 `node_modules` 中链接到 `dsh-plugin/`。DSH 正在运行时，其 HMR 会监听 profile 清单并自动生效；DSH 之后才启动时，下次启动即会加载。该自动启用只发生在默认端口 4368，可用 `--no-dsh-plugin` 关闭。

插件在 DSH 页面里立即读取并上报当前会话，切换项目随之立刻生效。没有检测到该插件（例如还没启动过 DSH、尚无 profile）时仍会退回读磁盘的方式，只是要等约 5 秒的刷新；稍后启动过 DSH 后重启 Git Panel 即可补上自动启用。

## 回归检查

在项目根目录运行 `python3 -m unittest discover -s tests -v`（Windows 可用 `py -3`），并在 `web` 目录运行 `npm run build`。测试在临时仓库中覆盖首提交、暂存、分支推送、回滚、冲突以及初始化逻辑。

## 前端开发

先让 `server.py` 在 4368 端口运行，再启动 Vite 开发服务器（热更新，`/api` 转发给 `server.py`）：

```bash
cd web && npm run dev
```

然后打开 <http://localhost:5173>。改完后运行 `npm run build` 更新 4368 端口上的页面。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `Start-MacOS.command` / `Start-Windows.cmd` | 双击初始化并启动服务 |
| `LICENSE` | 项目 MIT 开源协议全文 |
| `setup.sh` / `setup.ps1` | macOS / Windows 一键环境检测和初始化入口 |
| `setup_env.py` | 公共初始化逻辑，检测依赖、构建前端、首次配置及桌面服务启动 |
| `desktop/` | Electron 桌面应用、启动界面与跨平台打包脚本 |
| `setup_node.py` | 自动查找、切换或下载兼容 Node.js 版本 |
| `server.py` | HTTP 服务和全部 Git 操作，提供 `web/dist` 里的页面 |
| `web/src/App.vue` | 页面布局和顶栏 |
| `web/src/components/` | 各面板：仓库、提交、更改、提交图、差异、冲突编辑器，以及对话框、下拉框、悬停卡片 |
| `web/src/actions.ts` | 面板触发的全部操作（调用 `/api`） |
| `web/src/store.ts` | 共享状态、`call()` 和忙碌状态 |
| `web/src/hot.ts` | 跟随前台项目、热更新和刷新后恢复视图 |
| `web/src/lib/` | 语法高亮、补丁解析、提交图布局、格式化 |
| `claude-session.swift` | 读取 Claude 桌面端当前会话 ID、识别 Claude / Codex / DeepSeek Harness / WorkBuddy 前台应用的辅助程序 |
| `ensure-launch-entry.py` | Claude Code SessionStart 钩子，写入 `.claude/launch.json` 入口 |
| `dsh-plugin/` | DeepSeek Harness 客户端插件：立即上报当前会话，切换项目不用等待 localStorage 落盘 |
