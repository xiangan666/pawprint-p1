# 错误处理

## 原则

- 预期失败用返回值或带固定消息的类型化错误表达，不靠异常做流程控制：
  - `ShelfFiles.get`：不存在返回 `""`，读取/解析失败返回 `null`；`put`、`remove` 返回布尔。
  - `AiRelay`、`AiProfiles`、`UpdateDownload` 等用内部 `Failure`（中文固定消息）抛出，由桥/命令层捕获后回固定错误。
  - `LabelSpec` 对越界参数抛 `IllegalArgumentException`（输入或编程错误）。
- 给用户的消息只能来自固定短语；异常类名/栈帧只经 `MaintenanceLog.fault` 记入日志，异常 message、路径、供应商响应体、堆栈原文都不得到界面。

## 原生边界

- 来自 JS 的 JSON 按不可信输入处理：`getInt/getString/getJSONArray` 的缺失、类型错误、越界都可能抛异常，外层必须捕获并转成固定错误（例如 `AI 请求格式无效，请重新发送`）。
- `@JavascriptInterface` 方法不把异常抛回 WebView；要么返回安全值，要么在内部捕获并通过事件报错。未知 action 不做事。
- 异步回调的错误必须带回原 `request` 并检查页面代次；页面切换后的失败也丢弃。
- 捕获范围尽量窄，不要用空的 `catch (Exception ignored)`。允许为了兜住畸形输入/资源错误捕获 `IOException | RuntimeException | OutOfMemoryError`，但要给固定提示，并只在日志里用 `fault` 记类型与有限栈帧。
- `OutOfMemoryError` 只用于保护已打开的数据（过大图片/JSON/包），不要立刻重复同样的分配或重试。

## 未知结果不是成功

- 蓝牙打印、文件导出、安装和 MCP 交接都有“已发出但未确认”的状态。成功必须有匹配的回执：
  - `P1Printer` 只在任务完成且 `session/job/pageKey` 匹配时回成功；超时、断连、取消按未知处理，界面提示检查出纸后再由用户决定。
  - 更新下载完成后还要过 SHA-256、大小、包名、versionCode、签名；交给系统安装器后不等于已安装，以系统结果/重新打开后的版本为准。
  - MCP `pending_confirmation` 等待手机确认，`submitted` 仅表示提交，`user_action_required` 需要用户继续。超时先查原会话 `result` 和实物，不能换编号自动重试。
- 取消后的迟到成功/失败一律忽略（检查 active/request/generation）。
- 不要自动重试会产生副作用的操作（打印、安装、MCP 写入、迁移）；只允许幂等的读取/检查重试，并受时间与次数上限约束（如 `PrinterLink.retry`）。

## 失败时保住旧数据

- 新记录 → 新索引 → `root` 的顺序发布；`root` 前失败回滚本次未发布记录，读取失败后 `blocked=true` 禁止保存（详见 `storage-guidelines.md`）。
- 转换或验证失败按 `upgrading` 恢复旧数据，恢复未完成时保留日志。`finishUpgrade` 写盘失败还原 `configBuild`、`studio` 和 `aiUpgradePending`。仅旧 AI 密文读取阶段的密钥异常可延后，不能吞掉文件或格式错误，见[存储与迁移](./storage-guidelines.md)。
- 更新校验失败删除临时包，不动当前安装。
- 清理旧文件失败不影响主操作成功，但要记固定日志，之后可再清。

## 常见错误

- 把 `ShelfFiles.get` 的 `null` 当作空字符串 → 把读取失败当成空库覆盖用户数据。禁止。
- 把 `e.getMessage()`、供应商 error body、`Location` 头直接回前端或写日志。禁止。
- 打印超时后用同一个 job 自动重发，造成重复出纸。禁止。
- 在后台线程直接调用 WebView / `send` 而不切主线程，或不检查 generation。禁止。
