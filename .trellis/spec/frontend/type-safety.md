# 类型与输入校验（无 TypeScript）

项目没有 TypeScript、类型声明或构建期检查。运行时校验就是全部安全网：所有跨边界数据（导入文件、旧版本数据、`pawEvent`、shelf 记录、AI 回复与操作、聊天文件、localStorage）都按不可信输入处理，先校验再使用。

## 基本工具与规则

- 用 `Number.isInteger`、`Number.isFinite`、`Number.isSafeInteger`、`Array.isArray`、`typeof`、`Object.prototype.hasOwnProperty.call`；不要用 `==`/真值判断代替类型判断。整数必须检查范围后再用。
- 对象枚举只用自有属性（`hasOwn`）；拒绝 `__proto__`/`constructor`/`prototype` 这类键进入合并逻辑；不要用对象展开合并未校验的用户对象到原型链上。
- 字符串检查 `typeof` 与长度上限，拒绝 NUL/控制字符（AI 路径还会拒绝孤立代理项），保留前按契约 `trim`；id 用固定正则（画布 `^b[0-9a-z]{1,24}$`、AI 标识 `^[a-zA-Z0-9_-]{1,64}$` 一类，按所在协议既有正则）。
- 枚举只接受白名单数组；颜色/模式/题型/字体等未知值回退到默认或拒绝，取决于入口；不要透传未知字段。
- JSON 解析包在 `try/catch` 中；不用 `eval`/`new Function`；不信任 `JSON.parse` 得到的原型或长度。解析失败返回 `null`/抛固定中文错误，不把原始 JSON 回显给用户。
- 所有上限只在共享校验函数里维护：设计/层数 `PawDesign.limit=80`、画布 12、会话 24×60、单条消息 262144、上下文摘要 2400、模板文件 ≤12 MiB（JSON，图片展开后 ≤48 MiB）。新增限制先改共享常量与校验，再改 UI。

## 各入口的严格度

| 入口 | 函数 | 策略 |
|---|---|---|
| 旧版本/已保存设计 | `PawDesign.restore`、`PawPortable.decode` | 可修复历史差异：有限数值钳位、丢弃未知字段、越界返回 null。写回前要保证再次 `restore` 稳定（往返测试） |
| 导入/导出交换文件 | `PawPortable.encode/decode`、`PawExchange` | 严格校验格式、大小、引用、页数、图层上限；内容/尺寸不符就拒绝，不“尽量修” |
| AI 操作 | `PawAiOps.prepare/apply/decode` | 与 `prepare` 时同一快照；所有 key、op、id、属性白名单与范围必须通过，任何不合法整批拒绝，**不能靠 restore 静默修复** |
| MCP 工具 | `mcp.js` 的 `validate`、`mcp-tools.js` 的业务校验 | 按注册表拒绝未知字段、越界与错误类型；嵌套图层操作仍交给 `PawAiOps`，不可直接展开进配置。写操作另核对版本和调用有效性 |
| 旧版加密配置 | `upgrade.js` 的 `start` | 三态字符串只放行 `ready`、`deferred`；未知值、`invalid`、旧布尔值均不能提交 |
| 本轮附件 | `ai-panel.js` 的 `attachment`、`compose`、`send` | 匹配选择器类型及请求号；文本非空，JPEG 须解码后转 PNG；校验数量、模型能力和 UTF-8 整包大小。文件名和内容不授予操作权限 |
| shelf / 原生事件 | `shelf.js`、各 `pawEvent` 分支 | 字段类型、长度、id/ref 存在性、session/request/epoch 匹配；失败设置 blocked 或丢弃事件 |
| 聊天记录/文件 | `chat.js`、`chat-format.js` | 格式号、会话/消息数、role、长度、路径限制；渲染用 DOM/`textContent`，超大数据回退纯文本 |
| AI 回复 | `chat-tools.js`、`ai-panel.js` | 文本/流只作为数据渲染；引用链接只走 `post('aiSource',{url})` 由原生 `safeLink` 校验；不执行模型给的代码/URL/HTML |

## 设计对象不变量

- 设计纸型为整数 mm（`w` 30–48、`h` 20–60），图层 `x/y/w/h` 是整数打印点；`turn` 0–3。`locked/hidden` 为可选布尔标记，`group` 是 1 至 `PawDesign.limit` 的整数编号，同组至少两层且锁定、隐藏状态一致。
- 图层 `w/h` 始终描述当前可见框；复用 `PawDesign.bounds/scaleGroup/fit` 和编辑器已有变换，别按 `turn` 再交换一次。`PawAiOps.prepare` 投影的画布宽高也用点，不要把它当成 `status` 中的毫米值。
- 文本、二维码、条码、绑定字段都有内容上限与枚举（见 `ai-ops.js`/`design.js` 的校验和系统提示）；新增元素属性要同时改这些校验、`restore` 和测试，否则 AI/导入会被拒绝而 UI 能保存。
- 元素引用在保存文件中是索引/id（按协议），AI 请求的 `b1:e2` 是会话内临时身份；不要把它持久化。图片和手绘数据只在本机，AI `prepare` 会去掉 `pic`/`points` 等源数据，只发描述。
- `PawAiOps.apply` 只能改本次 `prepare` 选中的画布，保留未选画布；结果必须通过严格 `same()`/同类校验，处理过程中不修改输入快照。应用失败不留部分改动。

## 校验错误

- 错误信息固定、中文、短（测试会检查中文且长度有限）。说明哪里不合法，但不泄漏内部数据结构/堆栈；校验函数抛 `Error`，由 UI/命令边界捕获。
- 批量操作（导入、AI、打印页范围）先校验全部再执行；不要“前几项成功，后面报错”。
- 校验失败后状态保持不变；测试用“操作前后 JSON 相同”断言（参考 `tests/ai-ops.cjs` 的 `reject()`）。

## 测试

- 新增校验补 Node 测试：合法边界、越界、类型错误、未知字段、重复 id、超长、孤立代理项/控制字符、原型污染键、批处理中途失败不生效、往返稳定。
- 修改共享校验后跑 `bash scripts/test.sh`。模板、索引和回滚看 `tests/canvas.cjs`、`tests/workspace.cjs`；操作与跨桥输入看 `tests/ai-ops.cjs`、`tests/mcp.cjs`、`tests/assistant.cjs` 和 `tests/connected.cjs`。
