# git-panel

本地 Git 工作台：一个运行在 `127.0.0.1:4368` 的网页面板，自动跟随 Claude 桌面端（或 Codex）当前会话所在的项目，在浏览器里完成常用 Git 操作。

## 功能

- 多仓库总览：全部检查更新、全部拉取、全部推送
- 更改列表、暂存 / 取消暂存 / 丢弃、提交、贮藏
- 分支切换、拉取（快进或合并）、推送、远端设置
- 提交图、回滚、检出指定提交
- 合并冲突处理
- 一键"推送"：暂存全部改动，用 AI 生成中文提交信息，提交并推送
- 初始化 Git 仓库并设置远端 origin
- 修改 `index.html` 或 `server.py` 后自动热更新

## 运行环境

- macOS（跟随当前会话依赖辅助功能权限）
- Python 3（只用标准库）
- Git
- 生成提交信息需要本地 `http://127.0.0.1:3456/v1/messages` 上有兼容 Anthropic Messages API 的服务

## 启动

编译辅助程序（用于读取 Claude 桌面端当前会话）：

```bash
swiftc -O claude-session.swift -o claude-session
```

启动服务：

```bash
python3 server.py --port 4368
```

然后打开 <http://127.0.0.1:4368>。首次使用需要在"系统设置 → 隐私与安全性 → 辅助功能"里给运行服务的程序授权。

常用参数：

| 参数 | 说明 |
| --- | --- |
| `--port` | 监听端口，默认 `4368` |
| `--root` | 扫描仓库的目录，可重复；默认 `~/Desktop/my-projects` 和 `~/Desktop/projects` |
| `--no-claude-hook` | 不在 Claude Code 设置里注册 SessionStart 钩子 |
| `--no-reload` | 关闭热更新 |

如需开机自启，可以写一个 LaunchAgent（`~/Library/LaunchAgents/com.git-panel.server.plist`），用 `/usr/bin/python3` 运行 `server.py`，日志输出到 `logs/git-panel.log`。

## 在 Claude 桌面端里打开

服务启动时会把 `ensure-launch-entry.py` 注册为 Claude Code 的 SessionStart 钩子。每次会话开始，它会往项目的 `.claude/launch.json` 里加一条"Git 工作台"入口（指向 `http://127.0.0.1:4368`），这样在 Claude 桌面端的预览面板里就能直接打开面板。已有的入口不会被修改。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `server.py` | HTTP 服务和全部 Git 操作 |
| `index.html` | 面板页面 |
| `claude-session.swift` | 读取 Claude 桌面端当前会话 ID、前台应用的辅助程序 |
| `ensure-launch-entry.py` | Claude Code SessionStart 钩子，写入 `.claude/launch.json` 入口 |
