# Git Panel 联动

Git Panel 跟随 DeepSeek Harness 当前会话所在的项目。DSH 会把当前会话保存在渲染进程的
`localStorage` 中，但 Chromium 大约 5 秒后才会把它写入磁盘，因此直接读取磁盘上的值会
在切换会话时慢好几秒。

这个插件在 DSH 页面里同步读取 `dsh.sessions.current`，一旦变化就通过
`http://127.0.0.1:4368/api` 告诉 Git Panel（仅本机回环地址）。Git Panel 记录下这个
会话，所以切换项目可以立即生效；插件没有加载时，Git Panel 仍会退回读取磁盘上的
localStorage 与会话记录。

Git Panel 服务启动时会自动检测 DSH profile，并把本插件加入该 profile 的
`package.json`（`dependencies` 与 `dsh.profile.bundles`）和 `node_modules`，
不需要在插件页手动安装。也可以随时在 DSH 的插件页停用或移除它。

仅在 Git Panel 运行于默认端口 4368 时有效。卸载插件不会删除 Git Panel 的数据。
