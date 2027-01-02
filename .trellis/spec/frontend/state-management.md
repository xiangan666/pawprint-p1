# 状态管理

## 单一负责者

| 状态 | 负责模块 | 说明 |
|---|---|---|
| 已保存画布、打印页、草稿副本、脏标记、工坊撤销与重做 | `boards.js` | `committed` 永不原地改；`pages` 是编辑副本；`dirty` 表示未保存；最多 12 个画布。工坊只保留一步替换快照 |
| 编辑会话（选中的元素、手势、缩放、撤销/重做、剪贴板） | `designer.js` | 最多 60 步撤销；不负责持久化，变更时通过回调通知 |
| 纸张与打印设置 | `studio.js` 的 `store` + `boards.settingsState()` | 同纸型的打印设置可独立提交，不能把草稿内容一起写进“已保存” |
| 存储引擎 | `shelf.js` | `read/load/save/raw`；负责 root/索引/记录和失败回滚 |
| 会话与 AI 偏好 | `chat.js` | 最多 24 个会话、每个 60 条、单条 ≤262144 字符；永久会话才写盘，临时会话不写 |
| 上下文摘要 | `chat-memory.js` | 是读取游标，不重写历史；摘要 ≤2400 字符 |
| 打印批次、附件、AI 请求 | `queue.js`、`ai-panel.js` | 分别持有不可变待印页、待发预览和当前请求；不要写入工作区 |
| MCP 版本与确认单 | `mcp.js` | 版本描述当前可操作状态；每张票据只归签发时的客户端，不写入本机库 |

## 草稿与已保存

- `boards.list()` 是编辑副本，`boards.state()` 是打印依据。`select(id)` 切换到已有页时尝试同步保存 `printId`，不提交设计。`boards.printable()` 仅在 `activeId===printId && !dirty.has(activeId)` 时为真；`pending()` 则看全套。不能用后者拒绝干净的当前页，也不能因有旧 `printId` 就放行新稿。
- 不可打印时 `paint()` 展示带“未保存”的编辑稿，禁用当前 PNG 导出；打印范围不得包含该稿对应的旧页。MCP `preview` 默认可看编辑稿，复核出纸内容须显式指定 `saved:true`。模板另存或导出编辑稿不代表已更新打印页。
- `boards.commit()` 调用注入的 `save` 一次提交全部页和顺序；仅成功后 `accept(data)`、清 `dirty` 和撤销记录、增加修订号。写失败保留草稿，不能把 `select()` 返回真误解为已持久化。
- `boards.settingsState()` 只复制纸张/打印类键到已保存配置，不包含 design。不要为了“顺手”把其他设置也并进 `state()`，导致草稿内容被一起提交。
- 已发布记录不可变（见 `../backend/storage-guidelines.md`）：每次保存写入新记录并最后写 root；回滚时只删除本次未发布的新记录。`archive`/历史快照与当前页绑定身份，不靠数组下标。
- `boards.id()` 返回当前画布身份，不是页码。套用整套模板时分配新 ID。AI 和 MCP 图层引用 `board:eN` 只适用于生成它的编辑快照，重排或换版本后要重新读取。
- 原生 `shelfGet` 返回 `null` 表示读取失败，空串才是不存在。`shelf.js` 的 `read()` 在根或索引损坏时设置内部 `blocked`，返回 `{readFailed:true,autoUpdates:false}`，后续 `save()` 拒绝写入。不能当成空库、用默认画布覆盖。恢复成功前不要清警告。

## 渲染与派生状态

- 没有响应式框架。状态改动后显式调用负责者的刷新入口（`render`、`paint`、`note`、`refresh`），不要指望监听器自动传播。
- 派生值（缩略图、能否撤销、页码摘要、统计）从源状态计算或缓存时必须有失效点；不要把它另存为可编辑的第二份“真相”。
- 跨模块不共享可变对象：`PawDesign.copy`/`deep` 后再交给其他画布；传给原生/异步回调的必须是不可变快照（如队列里的 `pages`、`payload`）。
- 画布变更通过 `PawDesign` 的几何/元素函数或既有 inspector/designer 操作；绕开它们直接改 items 会被 `restore`/AI `same()` 拒绝或产生不一致。

## 请求、代次与生命周期

- 选择器、配置和 AI 回包核对当前 `type` 与 `request`。出纸前另核对连接、`epoch` 和前台状态，回执必须匹配原任务。不同业务的关联字段见[原生桥](../backend/webview-bridge.md)。
- `studio.js` 的 `window.pawEvent` 是唯一事件分发点；新增事件在这里路由。原生回包不带 JS 调用栈或错误对象，只带固定字段。
- 页面隐藏时停止队列后续页和校准续打，清理蓝牙候选；短暂离开不等于页面销毁。系统文件选择器可能在此时占据前台。切换标签页本身不提交设计。
- `reset()`/页面代次用于原生侧丢弃迟到回调；JS 侧同样要作废旧 ticket/关闭弹层请求，所以不要只依赖原生。
- 已发出打印或安装请求但没有终态证据时提示核对，不自动重试。

## 启动迁移

`PawUpgrade.start` 在创建编辑器前验证旧数据。第 82 步只能写 `check(['ready','deferred'].includes(native.upgradeAi()))`，不能写 `check(native.upgradeAi())`：`'invalid'` 也是真值，旧布尔测试替身也不符合协议。第 95 步提交失败仍须按备份恢复；提交后只清理残留。`deferred` 允许离线启动，`aiUpgradePending()` 控制提示，普通查询不能重试或清除。详见[三态和失败矩阵](../backend/storage-guidelines.md#sharedpreferences-与迁移)。

## 同机 MCP 调用

1. `PawMcpTools` 在 `mcp-tools.js` 声明工具，`PawMcp` 以 `register(name,description,spec,run,mode='write')` 生成发现清单和校验器。`mcpCall` 的 `args` 是 JSON 字符串。读操作只投影必要字段；写操作先核对最新的 `version`，不要把 `boards.version()` 当成 MCP 版本，后者还覆盖连接、打印参数、库及其他状态。
2. 页面在后台仍响应时可改稿、保存、预览。先检查 `mcpValid(request)`；完成耗时排版后在写入前再执行 `c.guard()`。冲突报 `busy`，版本改变报 `stale`，禁止在页面恢复后重放。若普通写入后回包丢失，先读状态，不假设未生效。
3. 使用 `c.confirm(question,run)` 暂存敏感操作，只有 `mcpReply` 成功才登记 `pending_confirmation`。不得把混合删除拆成先改后问；保存若移除原打印页也要确认。前台仅展示一张有效确认单，复核原 `client`、上下文、墙钟与单调时钟的 120 秒期限；**先认领，再执行**。已展示后失去前台则失效。
4. `result`/`cancel` 只接受本客户端的 `ticket`。`submitted` 不是完成；未收到回执不能重打。轮换、停服和 `pagehide` 清票。用 `tests/mcp.cjs` 对照[原生约束](../backend/local-mcp.md)验证后台编辑、越权取票、拒绝、过期、迟到回执和撤权。

## 浏览器测试替身

- 无 `PawAndroid` 时，`shelf.js` 用 `localStorage` 存整包，`PawUnpack` 仅负责解包。Playwright 用 `addInitScript` 注入桥替身，手动触发 `pawEvent`。旧式替身可用 `read/save/post`；分片存储须模拟 `shelfGet/shelfPut/shelfRemove`，升级场景还须模拟版本和三态返回值。生产路径不检测测试环境、不写测试开关。
- 不要在测试里为了通过而改真实数据结构；新增迁移/回滚逻辑要在 Node 测试中可复现。

## 常见错误

- 在 `boards.state()` 上直接改 design/配置；把 `pages`（草稿）当已保存版本打印。
- 忽略保存/读取布尔值或 `null`，继续标成成功/空库。
- 只检查 `request` 不检查会话/页面代次，页面已切换还应用迟到 AI/打印结果。
- 用 `Date.now()` 当唯一持久 id 或碰撞后覆盖；用数组下标引用画布。
- 失败/取消后保留旧 ticket 仍可接受下一个事件。
