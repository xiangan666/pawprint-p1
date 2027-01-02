# Ubuntu / Termux 集成（原生侧）

涉及 `UbuntuBridge`、`UbuntuCommand`，前端见 `ubuntu.js`、`studio-ai.js`。

## 环境与权限

- 只连官方 Termux：包 `com.termux`、服务 `com.termux.app.RunCommandService`、权限 `com.termux.permission.RUN_COMMAND`。检测服务已启用、已导出、权限包名匹配才算“已安装”；启动前必须已获运行时授权。
- 固定通过 `proot-distro login --isolated --user root pawprint` 进入 Ubuntu 24.04 的 `pawprint` 容器；`check/install` 的自检脚本要求 `/etc/os-release` 为 `ubuntu:24.04`、uid 为 0，并带 `PawPrint:Ubuntu 24.04` 标记；不满足就报环境校验失败。不要放宽到任意发行版或让用户手填 rootfs。
- `install` 只安装 `proot-distro` 和 `ubuntu:24.04`；超时 30 分钟。`run` 单条命令 ≤8192 字符、非空、无 NUL；标准输出与错误合并后截断到 32768 字符（不切断代理对字符）。`stop` 执行 `proot-distro kill pawprint`，只保证停止等待；`install` 的停止不保证安装真的中止，提示稍后检测。

## 协议与安全

- action/op 只允许 `status/open/authorize/check/install/run/stop`；其他忽略。`open` 只启动 Termux 或打开官方发布页；`authorize` 请求 `RUN_COMMAND` 权限。`status` 无需授权即可查询。
- 同一时间一个前台请求（记录 `active/op/token`）。`foreground=false` 时除查询/打开/授权/停止外拒绝执行；请求带 `target` 停止时才允许结束对应任务。页面切换 `reset()` 清空活动状态和权限请求。
- 结果用一次性能力：随机 token 作为显式广播 action，`PendingIntent` 只指向未导出的 `UbuntuBridge$Receiver`；`RESULT_OK` 且含 `exitCode` 才算有效；命令必须出现结尾标记 `PawPrint:command-finished` 才认为输出完整。静默成功（空输出）与空确认要区分；没有结束标记按“执行结果未知”处理。
- Termux 的 Intent 参数通过 `RUN_COMMAND_ARGUMENTS` 传数组，最后一项交给 guest bash 解释；不要把用户命令拼进 shell 源码之外层参数，不要让 guest 之外的 shell 解释它。保留 `--noprofile --norc`。
- 任意命令只在用户明确发起时运行。AI 自主模式（最多 8 步）必须由前端勾选同意并明确警告：可联网、安装软件、读写删除文件、命令输出会发给模型；PRoot 不是安全沙箱，不要存放秘密。原生不替代前端的确认/警告。
- 输出/命令/路径不得写入日志；日志只记 `[Ubuntu] op #id OK/ERROR exit=… 耗时`（固定格式）。不要把命令输出放入异常 message。

## 测试

- `tests/UbuntuCommandTest.java` 覆盖参数构造、长度/NUL 拒绝、framed/unframe、verified、clip（含代理对）。
- 界面测试用模拟原生验证：前台条件、一次一个请求、停止语义、结果未知提示、权限被拒不改状态。不要真的启动 Termux。
