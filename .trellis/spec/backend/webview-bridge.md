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
- `request` 必须是正的 JavaScript 安全整数（`requestId` 校验 ≤ `2^53-1`）。每个异步请求都带它，回包原样带回；前端只接受自己当时挂起的那个 id。
- 原生 → JS 只走 `MainActivity.send(type, key, value, …)`，它会转义并调用 `window.pawEvent(...)`。不要把原生字符串拼进 `evaluateJavascript` 的 JS 源码；大数组或回调通过现有 `send`/脚本生成函数（带转义）传。
- 事件字段要么是固定字符串，要么是经过校验的标量。错误文案用固定中文短语，不直接回传异常消息。

## 现有 action 与事件

- `AppBridge` 的直接方法：`diagnostic`、`buildNumber`、`previousBuild`、`hasPreviousData`、`upgradeAi`、`finishUpgrade`、`read`、`lastTrace`、`shelfGet/shelfPut/shelfRemove`，以及总入口 `post`。
- `post` 的 action 由 `MainActivity.handle` 分发，例如 `print`、`calibrationPrint`、`export`、`probe`、`pickPhoto`、`pickChatFile`、`pickTemplate`、`exportTemplate`、`downloadUpdate`、`installUpdate`、`aiStatus`、`aiAsk`、`aiCancel`、`aiSave`、`aiEdit`、`aiSearch`、`ubuntu…`。以代码为准，不要依赖过时的清单。
- 每个功能桥用 `interface Events { void send(String type, Object... fields); }` 解耦回主类；测试或替换回调时只实现这个接口。

## 请求身份与页面代次

- `pageGeneration` 在 `onPageStarted` 自增。`onPageStarted` 会 `reset()` 所有桥并清空 `pendingPhoto/pendingChat/pendingTemplate`。新加的异步工作必须在投递结果前确认 `generation == pageGeneration && !destroyed`，并且属于本次请求。
- JS 的 `request` 与管理 Activity 结果码的 `pickerCode()` 是两套编号。系统选择器的结果码由原生从 `FIRST_PICKER..0xffff` 轮转，避开三个 pending 选择器；不要拿 JS request id 当 `startActivityForResult` 的 requestCode。
- 选图、聊天文件、模板导入同时只允许一个 pending（内存里保存 id、事件名、结果码）；重复请求立即回固定错误（如“上一张图片还在处理，请稍后再选”）。`onActivityResult` 必须核对 requestCode 与 pending 身份，再把结果按原 request id 回复。
- 取消、返回、切到后台或页面跳转后，迟到的结果一律丢弃，不能写入新页面。取消用各桥的 `reset()`/`cancel()`，并让前端用 ticket/超时关闭挂起 UI。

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
