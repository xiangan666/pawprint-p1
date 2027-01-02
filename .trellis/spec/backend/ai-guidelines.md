# AI 集成（原生侧）

涉及 `AiBridge`、`AiStore`、`AiProfiles`、`AiModel`、`AiRelay`、`AiResponse`、`AiSearch`、`AiEditor`。前端协议见 `../frontend/ai-assistant.md`。

## 配置与密钥

- 供应商配置存 `AiStore`：AndroidKeyStore AES-256-GCM 加密，文件在 `getNoBackupFilesDir()/ai-relay-v1.bin`，`AtomicFile` 写入；密钥别名/文件不随备份。最多 32 份配置，名称 ≤40，记录 ≤16 KiB，整个明文 ≤ `AiProfiles.MAX_BYTES`。
- 配置只能由原生 `AiEditor` 修改（输入地址、Key、模型、协议等）。WebView 只看到选中配置的 `id/name/model/protocol/host` 与活动配置的 `endpoint/model/protocol/effort/budget/context/output`，永远看不到 Key。`hasSearchKey` 只返回布尔；搜索 Key 单独保存、不暴露。
- `AiBridge` 的 `aiSave`/`aiEdit` 触发原生对话框并在 `settings` 线程写盘；写失败必须保留旧配置并回 `ok=false`/固定错误。`AiBridge` 同一时间只允许一个编辑器。配置保存/切换会取消正在进行的请求。
- 不要在 Java 层新增打印、日志或事件字段暴露 Key；不要为了“方便调试”把配置写进 SharedPreferences/普通文件。

## 请求协议

- JS → 原生：`aiAsk` JSON 含 `profile`、`endpoint`、`model`、`system`、`text`、可选 `images`（最多 12 个 PNG data URL，单个与总计受 3 MiB 上限）、`history`（≤40 条，偶数条）、`search`（`gpt|search|deepseek`，仅 `scope=general`）、`stream`、`summary` 等。
- 原生先核对 `activeId == profile` 且 `endpoint/model` 与加密配置一致，再构造请求。不要在 JS 里拼 Authorization 或 base URL。
- 协议差异只在 `AiModel/AiRelay`（chat/completions/responses 等）里处理；`AiResponse` 统一解析正文、推理、用量、工具/搜索来源。新增协议必须加纯 Java 测试。
- 请求约束：HTTPS、无重定向、120s 超时、请求 ≤3 MiB、回复 ≤512 KiB、历史 ≤40、图片 ≤12；超出返回固定错误（如“发送内容超过 3 MiB，请减少图片或文字”）。不要通过提高上限绕过，先考虑分片/压缩。
- 搜索：固定 DeepSeek 搜索接口，只在 `scope=general` 且用户显式选 `search` 时调用；结果需清洗（`AiSearch`）并通过 `safeLink` 限制外部链接。搜索失败不能伪造成模型回答；区分“搜索超时，未请求模型”。

## 并发、流式与取消

- 同一时间只允许一个活动 `Call`（未结束或未取消）；新请求在有活动请求时回“请先等待或取消上次 AI 请求”。`aiCancel` 只取消 request id 匹配的活动请求。
- 流式增量最多每 40ms 合并一次并通过 `events.send("aiDelta", "request", id, "content", …, "reasoning", …)` 回前端；结束时先 flush 再发最终 `aiReply`（含 `error` 时为固定错误）。
- 所有 UI 事件切主线程，检查 `call == active` 和页面 generation；`reset()` 取消活动任务、取消编辑器和超时任务。不要泄漏线程或 Handler 回调。
- 超时、中断、页面离开后不自动重试；`Call.timeout` 到点走取消并回 `AiRelay.TIMEOUT`。
- `settings`/`network` 执行器在 `close()` 关闭；不要在其他类重复创建每请求线程。

## 存储与迁移

- `AiStore.migrate` 由 `upgradeAi` 触发：只在新版本 code 高于 `configBuild` 时执行；迁移失败保留旧文件和旧版本标记，不能删除源数据。旧版明文配置的迁移要可重复执行。
- `AiProfiles` 每次加载校验条数、名称、endpoint、模型、协议与长度；发现损坏要报“读取 AI 配置失败，请清除后重新设置”而不是回退成空配置悄悄覆盖。
- 聊天记录/偏好属于前端存储（`aichats`/`aiprefs`），不要复制到 `AiStore`；Key 只留在 `AiStore`。

## 诊断与测试

- 日志固定格式：`[AI] #id ASK scope web=…`、累计耗时、`FIRST_DELTA`、`ERROR REQUEST/PREPARE`、配置保存条数；不记 prompt/回复/Key/URL/查询串。诊断回调只接受固定标签。
- 测试必须覆盖：endpoint 校验、profile/model 不匹配拒绝、3 MiB/历史/图片上限、超时/取消/并发拒绝、响应解析（含 SSE 与普通 JSON）、配置加解密与损坏恢复、迁移可重入。参考 `tests/AiRelayTest.java`、`tests/AiProfilesTest.java`。
