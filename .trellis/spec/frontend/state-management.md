# 状态管理

## 单一负责者

| 状态 | 负责模块 | 说明 |
|---|---|---|
| 已保存画布、打印页、草稿副本、脏标记、撤销栈 | `boards.js` | `committed` 永不原地改；`pages` 是编辑副本；`dirty` 表示未保存；最多 12 个画布 |
| 编辑会话（选中的元素、手势、缩放、撤销/重做、剪贴板） | `designer.js` | 最多 60 步撤销；不负责持久化，变更时通过回调通知 |
| 纸张与打印设置 | `studio.js`/`mapsto` + `boards.settingsState()` | 设置可独立提交，不能把草稿内容一起写进“已保存” |
| 存储引擎 | `shelf.js` | `read/load/save/raw`；负责 root/索引/记录和失败回滚 |
| 会话与 AI 偏好 | `chat.js` | 最多 24 个会话、每个 60 条、单条 ≤262144 字符；永久会话才写盘，临时会话不写 |
| 上下文摘要 | `chat-memory.js` | 是读取游标，不重写历史；摘要 ≤2400 字符 |
| 原生请求/设备/打印队列/AI 网络 | 对应 Bridge + `queue.js`/`ai-panel.js` | 前端只保留一次进行中的 ticket 和截止时间 |

## 草稿与已保存

- `boards`: 只在 `boards.state()`（`committed`）上打印、导出、传给打印队列；草稿要用户先保存/应用才进入 `committed`。`PawQueue.check` 会对保存版本、连接、epoch、范围生成快照并在提交前复核，任何变化都要重新确认。
- `boards.save`/`store` 等写入失败必须返回/显示失败并保留编辑副本与脏标记；只有写入成功（或迁移验证/提交成功）才更新 `committed`、清 `dirty`。不要把“已保存”提示建立在内存 accept 上。
- `boards.settingsState()` 只复制纸张/打印类键到已保存配置，不包含 design。不要为了“顺手”把其他设置也并进 `state()`，导致草稿内容被一起提交。
- 已发布记录不可变（见 `../backend/storage-guidelines.md`）：每次保存写入新记录并最后写 root；回滚时只删除本次未发布的新记录。`archive`/历史快照与当前页绑定身份，不靠数组下标。
- 画布 id 由 `boards.id()` 产生并唯一；`PawExchange` 导入/导出要保持身份。AI 操作里的 `board:eN` 只是本次请求的临时引用，不保存，操作应用前必须用同一快照 `prepare/apply`。
- 读取失败（`shelf.js` 返回 `null` 或 `blocked`）时进入只读/警告状态，所有保存被拒绝；不能把失败当成空库、用默认画布覆盖。恢复成功前不要清警告。

## 渲染与派生状态

- 没有响应式框架。状态改动后显式调用负责者的刷新入口（`render`、`paint`、`note`、`refresh`），不要指望监听器自动传播。
- 派生值（缩略图、能否撤销、页码摘要、统计）从源状态计算或缓存时必须有失效点；不要把它另存为可编辑的第二份“真相”。
- 跨模块不共享可变对象：`PawDesign.copy`/`deep` 后再交给其他画布；传给原生/异步回调的必须是不可变快照（如队列里的 `pages`、`payload`）。
- 画布变更通过 `PawDesign` 的几何/元素函数或既有 inspector/designer 操作；绕开它们直接改 items 会被 `restore`/AI `same()` 拒绝或产生不一致。

## 请求、代次与生命周期

- 请求协议：`request` 是正安全整数；同一个动作同一时间只挂起一个 ticket（`{request, deadline, …}`）。事件先核对 `type`、`request`、`session/epoch`、页面可见性，过期/不匹配直接丢弃，不 toast 成功或失败。
- `studio.js` 的 `window.pawEvent` 是唯一事件分发点；新增事件在这里路由。原生回包不带 JS 调用栈或错误对象，只带固定字段。
- 页面/前后台：`visibilitychange`、`pagehide` 时收尾（聊天 flush、打印队列停止后续、间隙测量/Ubuntu 取消、空闲状态清理）。页面切换本身不提交草稿；`boards` 仅在显式保存/申请设置时写盘。
- `reset()`/页面代次用于原生侧丢弃迟到回调；JS 侧同样要作废旧 ticket/关闭弹层请求，所以不要只依赖原生。
- 取消用户发起的副作用操作时，把状态标成“未知/请核对”（打印、安装、外部命令），不要乐观标失败后允许自动重试。

## 浏览器测试替身

- `tests/*.cjs` 没有 `PawAndroid` 时，`shelf.js` 用 `localStorage` 或 `PawUnpack` 整包；Playwright 用 `addInitScript` 注入最小 `PawAndroid`（`read/save/post` + 手动触发 `pawEvent`）。生产路径不检测测试环境、不写测试开关。
- 不要在测试里为了通过而改真实数据结构；新增迁移/回滚逻辑要在 Node 测试中可复现。

## 常见错误

- 在 `boards.state()` 上直接改 design/配置；把 `pages`（草稿）当已保存版本打印。
- 忽略保存/读取布尔值或 `null`，继续标成成功/空库。
- 只检查 `request` 不检查会话/页面代次，页面已切换还应用迟到 AI/打印结果。
- 用 `Date.now()` 当唯一持久 id 或碰撞后覆盖；用数组下标引用画布。
- 失败/取消后保留旧 ticket 仍可接受下一个事件。
