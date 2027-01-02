# 日志规范（MaintenanceLog）

## 现状

- 不使用 `android.util.Log`、`System.out/err`，也不写自由格式诊断文件。诊断事实统一交给 `MaintenanceLog`：3 个滚动文件 × 128 KiB（`events-0..2.txt`），放在 no-backup 私有目录；设置页显示精简日志，用户可手动导出完整 UTF-8 TXT。日志不自动上传。
- 主要入口：`MaintenanceLog.event(code, number)`、`outcome(type, key, value, …)`、`record(name)`、`fault(throwable)`、`version(text)`、`line(...)`（以源码为准）。`line` 会尽量遮盖 URL、口令、邮箱、蓝牙地址、单元号，但这只是兜底，不是可以记录敏感内容的理由。
- 前端只通过 `native.diagnostic(code, count)` 上报；未知或不匹配的 code 返回 `null` 被丢弃。

## 允许记录

- `event` 的固定枚举：迁移、界面、画布、AI、校准各组（`START_READY`、`UPGRADE_STEP`、`JS_ERROR`、`SAVE`、`CAL_ERROR` 等，完整列表在 `MaintenanceLog.java` 的 switch 里）；格式为 `[组] CODE #计数`。原生 `[迁移] VAULT_DEFERRED` 仅表明密文暂不可读，不代表密钥已丢失。
- `outcome` 的固定 type：`aiDocument`、`aiPicture`、`aiExport`、`templateFile`、`artwork`、`gapPhoto`、`calibrationPhoto`、`result`、`error`、`aiConfig`、`aiReply`、`updates`；只保留 request id 与成功/失败状态。
- `record`：只接受 `root`、`upgrading`、`aiprefs`、`aichats`、`myparts`，其他名字折叠成 `document`。新增持久化 key 如需出现在日志里，加到白名单并测试。
- `fault`：异常类名 + 最多 5 个 `net.pawprint.p1.` / `com.dothantech.` 栈帧，不含 message。
- 固定计数、耗时（ms）、版本号、白名单状态值、存储 key 白名单值。

## 禁止记录（任何形式，包括异常 message、堆栈局部、toast 原文）

- API Key、搜索 Key、Authorization/Cookie、密码、令牌、密钥别名或 KeyStore 内容；MCP 会话头、票据、调用参数、预览和结果全文。
- 用户内容：标签文字、图片、画布/模板/元素数据、聊天与 AI 提示词/回复、搜索词、文件名/模板名/画布名、元素库内容、命令与输出、文件内容。
- 标识：蓝牙 MAC、序列号、Android ID、Wi‑Fi SSID/BSSID、账号、绝对路径。
- 网络详情：自定义 AI endpoint、查询串、`AiSearch` 结果链接、供应商响应体/HTML。
- 把整份 JSON/请求对象序列化进日志。

## 新增诊断点

- 前端新 code 要先加入 `MaintenanceLog.event` 的白名单和分组，再使用；测试断言未知 code 返回 null、合法 code 的格式正确。
- 原生新日志优先复用 `event`/`outcome`/`record`/`fault`。确需新入口时，参数必须是固定枚举/计数/耗时等可验证标量，并写测试。
- 不要在 `MainActivity.log.accept` 里拼自由文本；需要新格式时在 `MaintenanceLog` 中造 helper，让调用方无法传入任意字符串。
- 日志写入失败（如磁盘满）不能影响主流程；`MaintenanceLog` 内部已有降级处理。

## 测试

`tests/MaintenanceLogTest.java` 覆盖白名单、脱敏、截断与滚动；改格式、上限或白名单必须同步测试。前端诊断通道在 `tests/studio.cjs` 中验证。
