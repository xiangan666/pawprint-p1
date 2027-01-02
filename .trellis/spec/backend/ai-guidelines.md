# AI 集成（原生侧）

涉及 `AiBridge`、`AiStore`、`AiProfiles`、`AiModel`、`AiRelay`、`AiResponse`、`AiSearch`、`AiEditor`。前端协议见 `../frontend/ai-assistant.md`。

## 配置与密钥

- 供应商配置存 `AiStore`：AndroidKeyStore AES-256-GCM 加密，文件在 `getNoBackupFilesDir()/ai-relay-v1.bin`，`AtomicFile` 写入；密钥别名/文件不随备份。最多 32 份配置，名称 ≤40，记录 ≤16 KiB，整个明文 ≤ `AiProfiles.MAX_BYTES`。
- 配置只能由原生 `AiEditor` 修改（输入地址、Key、模型、协议等）。WebView 只看到选中配置的 `id/name/model/protocol/host` 与活动配置的 `endpoint/model/protocol/effort/budget/context/output`，永远看不到 Key。`hasSearchKey` 只返回布尔；搜索 Key 单独保存、不暴露。
- `aiConfig` 的 `edit:true` 进入原生设置，`aiSelect` 按配置 ID 切换。`AiBridge` 同时只允许一个编辑器，`settings` 线程负责配置读写。失败回固定错误，不用空配置覆盖旧数据。
- 不要在 Java 层新增打印、日志或事件字段暴露 Key；不要为了“方便调试”把配置写进 SharedPreferences/普通文件。

## 请求协议

- JS → 原生：`aiAsk` JSON 含 `profile`、`endpoint`、`model`、`system`、`text`、可选 `images`（最多 12 个 PNG data URL，单个与总计受 3 MiB 上限）、`history`（≤40 条，偶数条）、`search`（`gpt|search|deepseek`，仅 `scope=general`）、`stream`、`summary` 等。
- 原生先核对 `activeId == profile` 且 `endpoint/model` 与加密配置一致，再构造请求。不要在 JS 里拼 Authorization 或 base URL。
- 协议差异只在 `AiModel/AiRelay`（chat/completions/responses 等）里处理；`AiResponse` 统一解析正文、推理、用量、工具/搜索来源。新增协议必须加纯 Java 测试。
- 请求约束：HTTPS、无重定向，对话限时 120 秒、请求 ≤3 MiB。顶层 `history` 是按用户、助手交替排列的完整问答（≤40 条、合计 ≤100000 字符）。工坊把历史封在 `text` 里，不能依赖顶层校验代替页面预算。
- `AiRelay.read` 限普通响应 512 KiB、模型列表 2 MiB；`AiResponse` 对流式传输另限 8 MiB、65536 个事件，累积的正文和思考内容合计仍不超过 512 KiB（UTF-8）。超限返回固定错误，不提高上限或截断后继续应用方案。
- 搜索：`gpt` 与 `deepseek` 由当前站点处理，只有 `scope=general` 且显式选 `search` 才单独请求固定的 DeepSeek 搜索接口。结果需清洗（`AiSearch`）并通过 `safeLink` 限制外部链接。搜索失败不能伪造成模型回答；区分“搜索超时，未请求模型”。

## 并发、流式与取消

- 同一时间只允许一个活动 `Call`（未结束或未取消）；新请求在有活动请求时回“请先等待或取消上次 AI 请求”。`aiCancel` 只取消 request id 匹配的活动请求。
- 流式增量最多每 40ms 合并一次并通过 `events.send("aiDelta", "request", id, "content", …, "reasoning", …)` 回前端；结束时先 flush 再发最终 `aiReply`（含 `error` 时为固定错误）。
- 所有 UI 事件切主线程，检查 `call == active` 和页面 generation；`reset()` 取消活动任务、取消编辑器和超时任务。不要泄漏线程或 Handler 回调。
- 超时、中断、页面离开后不自动重试；`Call.timeout` 到点走取消并回 `AiRelay.TIMEOUT`。
- `settings`/`network` 执行器在 `close()` 关闭；不要在其他类重复创建每请求线程。

## 附件输入

- `aiPicture/aiDocument` 只读取系统选择器授权的内容；回包带原 `request`。图片和 `AiPdf` 选页经本机处理后才交给页面预览，PDF 输入 ≤16 MiB；仅返回用户选定的一页，取消或异常时关闭资源，不把 URI 或整本 PDF 交给模型。
- `AiDocument` 只接受严格 UTF-8 文本或受支持的 DOCX/XLSX/PPTX。文字 ≤256 KiB，压缩包 ≤8 MiB、展开总量 ≤16 MiB、单个 XML ≤2 MiB、条目 ≤512。按格式提取可见文字，不执行宏、公式或外部引用；无效或超限时明确拒绝，不能截断冒充完整内容。
- 用户附件上限 4 项，不等于 `AiRelay.MAX_IMAGES`（还可能有工坊画布截图）。`AiModel.vision` 只认明确的输入能力，未知保留 `null`；兼容原 v3 与带标记的 v4。显式不支持时页面和原生都在联网前拒绝带图请求，不静默丢图。用 `AiDocumentTest`、`AiRelayTest`、`AiProfilesTest` 和 `tests/assistant.cjs` 验证；系统选择器和 PDF 渲染另测真机。

## 存储与迁移

- 遵循[第 82 步三态契约](./storage-guidelines.md#sharedpreferences-与迁移)。`AiStore.migrate` 在升级或待恢复时显式打开设置才执行。读取密文的密钥异常可以延后；格式错误或写入失败不能延后。重试不得创建替代密钥。
- `AiProfiles` 加载时校验条数、名称、endpoint、模型、协议与长度；失败显示固定错误，不能悄悄覆盖。不可读时仅原生明确二次确认的清除动作可以丢弃旧配置。
- 聊天记录/偏好属于前端存储（`aichats`/`aiprefs`），不要复制到 `AiStore`；Key 只留在 `AiStore`。

## 诊断与测试

- 日志固定格式：`[AI] #id ASK scope web=…`、累计耗时、`FIRST_DELTA`、`ERROR REQUEST/PREPARE`、配置保存条数；不记 prompt/回复/Key/URL/查询串。诊断回调只接受固定标签。
- 测试必须覆盖：endpoint 校验、profile/model 不匹配拒绝、3 MiB/历史/图片上限、超时/取消/并发拒绝、响应解析（含 SSE 与普通 JSON）、配置加解密与损坏恢复、迁移可重入。参考 `tests/AiRelayTest.java`、`tests/AiProfilesTest.java`。
