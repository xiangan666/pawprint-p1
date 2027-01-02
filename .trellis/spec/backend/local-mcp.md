# 同机 MCP 服务与工具约束

改动任一传输类、`MainActivity.AppBridge`、`mcp.js`、`mcp-tools.js` 或其调用的编辑、打印、交接操作时，先核对[工具清单与示例](../../../docs/MCP.md)。该服务只接受已授权的同机客户端，不是命令终端或通用文件接口。

## 传输和生命周期

- `McpBridge` 仅在用户开启后启动 `McpServer`，默认关闭、无常驻保活。固定 `http://127.0.0.1:19281/mcp`，精确核对 Host 与本轮 Bearer，拒绝网页来源；不得改成通配地址、放开 CORS 或允许 WebView 联网。令牌只由原生窗口展示和供用户复制；不写盘，不进页面、日志、模型或回包。
- 每条消息独立 POST；`initialize` → `notifications/initialized` → `tools/list` / `tools/call`。协商版本和会话分别核对，拒绝重复请求编号。`McpJson` 严格解析单个对象，拒绝重复键、超深嵌套与非法字符。请求体 ≤1 MiB，内层工具结果 ≤2 MiB。GET 405 不代表服务失效；需要释放会话时发带认证的 DELETE，不能假设关闭客户端必然释放。
- `McpBridge.Run.call` 只让工作线程等待。`McpCalls.open` 把 HTTP 会话映射为本轮内部 `client`，原生向页面发送 `mcpCall(request,client,tool,args)`，不会发送凭据。页面只用 `mcpValid(request)`、`mcpAlive(client)`、`mcpForeground()`、`mcpReply(request,json)`。单次调用至多 8 秒；原生以包含休眠时间的时钟检查，投递失败、超时、取消、页面重建、换令牌和停服都要作废旧请求，不得排队到解冻后补做。

## 工具与确认

1. `PawMcpTools` 注册中文说明、参数、处理函数，`PawMcp` 统一产出和校验 `inputSchema`。版本化写入要求最新 `version`；只读和控制项不加该字段。未知属性、错类型、越界和陈旧版本必须拒绝，不把传入的字符串当作选择器、路径、脚本或原生 action。
2. 普通编辑可在后台页面仍响应时进行；按 `status` → `layout` → 检查编辑稿 → `save` → `preview(saved:true)` 复核。整套保存不是单页保存。耗时预检后、改稿前再调用 `guard()`。版本不符返回 `stale`，冲突返回 `busy`，写失败返回 `storage`，保留原稿。不得静默换目标或自动重放。
3. 删除、撤销或丢弃、保存导致旧页消失、出纸、系统交接等走 `c.confirm`。混合 `layers_edit` 含删除时整批等待，不能先执行非删除项。先暂存，`mcpReply` 成功才登记 `pending_confirmation`；同一时间最多一张待确认单，120 秒内须由用户在前台确认。确认时复核上下文、双时钟、原会话存活、前台与版本，**先认领票据再执行**。`result`、`cancel` 必须匹配原 `client`；没有远程批准工具。
4. `submitted` 不等于已出纸；`requested` 和 `user_action_required` 也不等于系统操作已完成。打印走 `queue.check(true,track)` 或独立校准任务，检查会话、任务、页标识与设备再次就绪；停止只影响后续页。超时或失联按未知处理，先核对设备和实物。`queue_stop` 不是撤回已提交纸张。

## 回归门槛

- 改协议跑 `McpServerTest`（回环认证、异常帧、协商、限额和撤权）及 `McpCallsTest`（并发、超时、迟到、关闭）。改工具跑 `node tests/mcp.cjs`，至少验证成功、取消、过期、跨会话查询被拒、失败不写入及切后台不补打。入口为 `bash scripts/test.sh`。
- 与注册表同步更新文档的必填、可选、单位、状态和确认要求。标准 SDK 回环、模拟 Android 桥、手机 DSH 和 P1 实印是四种不同证据，不得相互替代。不得用真实令牌、模型计费或真实出纸充当无人值守测试。
