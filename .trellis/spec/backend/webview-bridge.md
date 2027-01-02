# WebView 桥与线程约定

## 唯一入口与协议

页面只通过 `window.PawAndroid`（`MainActivity.AppBridge`）调用原生；不要再注册第二套 `addJavascriptInterface`。新增能力先加到 `AppBridge`，复杂功能再转给功能桥。

```
// JS
native.post(JSON.stringify({action:'print', request, session, job, pageKey, epoch, …}));
// 原生 → JS（唯一事件入口）
window.pawEvent({type:'…', request, ok, error, …});
```

- `AppBridge.post(String json)` 上限 16 MiB 字符，超限或不是对象直接丢弃。超过 1.1M 字符的包只在 WebView 桥线程上检查 `aiAsk`/`exportTemplate`（`AiRelay.fits` 或 `JsonReader` 只读路由字段），其他大包拒绝；不要在 UI 线程解析大 JSON。
- 采用 `request` 的选择器、配置等操作须用正的 JavaScript 安全整数（`requestId` 校验 ≤ `2^53-1`），回包原样带回，前端只接受当前挂起的编号。打印用 `session/job/pageKey`，而同机工具调用的 `request` 由原生签发，不能与页面主动请求混用。
- 业务事件的唯一页面入口是 `window.pawEvent(...)`。普通事件调用 `MainActivity.send(type, key, value, …)`；照片、模板和 `mcpCall` 可在工作线程用同一 `eventScript` 序列化，切回主线程核对请求身份后投递。不要把原生字符串直接拼进 `evaluateJavascript`。
- 事件用固定字段，按约定校验标量、对象及数组。错误文案用固定中文短语，不直接回传异常消息。

## 现有 action 与事件

- `AppBridge` 除 `post` 外提供 `diagnostic`、`buildNumber`、`previousBuild`、`hasPreviousData`、`upgradeAi`、`aiUpgradePending`、`finishUpgrade`、`read`、`lastTrace`、`shelfGet/shelfPut/shelfRemove`，以及 [MCP 请求有效性和回包方法](./local-mcp.md)。`upgradeAi()` 返回三态字符串，不得用真值判断。
- `post` 按固定 action 分发，例如 `print`、`calibrationPrint`、`verificationPrint`、`export`、`probe`、`pickCalibration`、`pickGap`、`pickArtwork`、`importTemplate`、`exportTemplate`、`aiConfig`、`aiSelect`、`aiPicture`、`aiDocument`、`aiExport`、`aiAsk`、`aiCancel`。`mcpStart/Stop/Rotate/Token/Status` 表示五个带 `mcp` 前缀的本机控制动作，不是远程工具。
- 功能桥通过回调解耦主类。MCP 在工作线程准备转义过的 `mcpCall` 事件，主线程核对代次后投递，不能在主线程或 JS 桥线程等待页面回包。

## 请求身份与页面代次

- `pageGeneration` 在 `onPageStarted` 自增。`onPageStarted` 会 `reset()` 所有桥并清空 `pendingPhoto/pendingChat/pendingTemplate`。新加的异步工作必须在投递结果前确认 `generation == pageGeneration && !destroyed`，并且属于本次请求。
- JS 的 `request` 与管理 Activity 结果码的 `pickerCode()` 是两套编号。系统选择器的结果码由原生从 `FIRST_PICKER..0xffff` 轮转，避开三个 pending 选择器；不要拿 JS request id 当 `startActivityForResult` 的 requestCode。
- 选图、聊天文件（含对话导出）、模板交换**各自**只保留一个待处理请求。选图的同编号同事件、模板的同编号重入直接忽略；同类其他冲突返回固定错误。`onActivityResult` 按结果码找到请求，异步回包前再次核对请求对象，再按原 `request` 回复。取消当前选择应通知页面释放等待状态，不向新请求投递旧结果。
- 取消、过期、换页或身份不匹配的回执一律丢弃。短暂切后台不等于页面已销毁：系统选择器需要接回原请求，MCP 可在页面仍响应时改稿；出纸授权和已展示的确认不能沿用到下次前台。

## 线程模型

- `@JavascriptInterface` 方法运行在 WebView 桥线程，不是 UI 线程。`post` 只负责大小检查和大包分流，语义处理经 `runOnUiThread` 进入 `handle`。
- 文件写入用 `MainActivity.fileWriter`（`newSingleThreadExecutor`），模板转储用 `templateIO`；AI 桥有自己的工作线程和 `cancel`；BLE 回调走 SDK 线程，再由 `P1Printer` 的 `Handler(Looper.getMainLooper())` 回主线程。禁止在 UI 线程做磁盘、网络、Base64 大图、PNG 解码以外的重活。
- 跨线程回调在触碰 WebView 前切回主线程；迟到结果按 generation/request 丢弃。`destroyed` 后不调用 WebView。
- 静态状态要非常谨慎：进程被回收后只有持久化数据能恢复。不要依赖静态字段保存用户数据。

## 输入边界

- 所有来自 JS 的键、id、文件名、协议字段都按不可信输入处理：检查类型、长度、范围和数组成员；失败时回固定错误，不抛到 WebView。
- JS 传来的地址不能直接打开或请求；外部链接只用 `AiSearch.safeLink` 允许的 HTTPS 地址，且由用户点击后交给系统浏览器。原生发起的网络请求只使用原生侧配置或代码内固定地址（见 `networking-security.md`）。
- 不把 `content://`、`file://` 或绝对路径交给 WebView 加载；照片转成数据 URL，导出用 SAF。

## 新增一个 action 的检查单

- [ ] 前端 `post(...)` 带 `request`（或明确的非请求动作），并在 `studio.js` 的 `window.pawEvent` 处理回包/错误。
- [ ] `MainActivity.handle` 增加分支；需要生命周期状态时新建 Bridge 或扩展现有 Bridge，不把逻辑堆在 `onActivityResult`。
- [ ] 回包带原始 `request`，检查 generation；`reset()` 清 pending；新工作线程在 `close()` 关闭。
- [ ] 结果必须可验证：操作在原生侧成功 ≠ 用户已拿到结果（例如文件写入、打印、安装）。
- [ ] 加对应 Java 纯逻辑测试；界面流程在 Playwright 测试里用模拟的 `PawAndroid` 覆盖。改了 `AppBridge` 暴露给 JS 的方法或类名时，查 `tests/package.py` 的符号断言是否需要同步。
- [ ] 不放开 CSP、不新增 `addJavascriptInterface`、不把网络请求移进 WebView。
