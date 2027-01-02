# 界面层质量与测试

## 环境与约束

- 没有 lint、格式化、类型检查或构建步骤；浏览器测试和 `scripts/test.sh` 是主要质量门。CI（`.github/workflows/ci.yml`）运行 `scripts/test.sh`，不构建 APK。
- 代码必须能在 Android WebView 中直接运行：不使用打包器、npm 依赖、ES module/import、Service Worker、网络字体。第三方代码只能放 `app/src/main/assets/lib/`、附许可证、保持离线可运行（现有 qrcode.js、JsBarcode）。
- CSP 与离线是硬约束：页面不发起任何 HTTP(S) 请求，测试会监听 `request` 事件，出现外部请求即失败。所有联网走原生桥。

## 测试

### Node 测试（无浏览器）

- `node tests/Xxx.cjs`，用 `node:test` + `assert`；纯模块通过 `vm` 在沙箱执行（如 `tests/ai-ops.cjs` 加载 `design/portable/ai-ops` 等），`window` 即上下文。不要依赖真实浏览器/时间/网络/原生。
- 适合测：设计恢复与几何、便携格式/图片解码限制、shelf 索引与回滚、AI 操作协议、上下文摘要、校准几何、文件名/校验规则。
- 新增文件要加入 `scripts/test.sh` 的运行列表；新增被测资产若影响打包，同步 `tests/package.py`。

### Playwright 测试（真实页面）

- `tests/studio.cjs`、`tests/creative.cjs` 等用 Chromium 打开 `file://…/index.html`；用 `addInitScript` 模拟 `window.PawAndroid`，用 `page.evaluate(e => window.pawEvent(e))` 注入回包。不得访问真实网络或真实设备。
- 导航测试必须覆盖 320×640、360×720、393×852、428×870、850×460、1152×780 六个视口；断言当前 tab 唯一、重复点击不切走、无横向溢出、底部导航可点、打印页不被遮挡；禁止页面滚动到底部导航后面。
- 每个错误/取消分支都测试：失败 toast/内联消息，状态未提交，按钮可恢复；长任务用受控事件推进，不 `sleep` 猜时间。截图仅在 `SCREENSHOTS` 环境变量设置时生成。
- DOM 测试断言语义（可见区域、`aria-current`、`aria-pressed`、`disabled`、输入错误标记、文本），不要依赖内部变量或脆弱的选择器层级；新增测试文件加入 `scripts/test.sh`。
- 改 UI 文本、页面结构、事件名或原生协议时先搜相关测试；不要只改实现让测试过。

### 跨层回归入口

| 测试入口 | 必须核对的行为 |
|---|---|
| `tests/connected.cjs` | 模拟桥使用真实三态字符串。旧密钥不可用时工作区可开，显式进入设置才重试；校验失败和提交失败仍回滚；不再出现命令入口 |
| `tests/assistant.cjs`、`tests/workspace.cjs` | 两模式附件、取消与迟到、能力拒绝、强制审阅；旧版多页、写入失败、默认当前页与显式选页互不干扰 |
| `tests/studio.cjs`、`tests/centering.cjs` | 前者同时运行 `calibration.cjs` 和 `strokes.cjs`。断言浓度 10/11/15、成功后才等就绪、A/B 顺序、旧样张、独立 V 验证与撤销 |
| `tests/borders.cjs`、`tests/symbols.cjs` | 旧稿不静默改、锁定与冲突拒绝、旋转后线段连通、预计纸面与打印点阵一致、码区可解码 |
| `tests/mcp.cjs` | 发现清单每项实际调用；模拟后台操作、确认单、超时、跨客户端拒绝、撤权和出纸回执。原生协议另跑 `McpServerTest`、`McpCallsTest` |

不要将浏览器模拟桥、Java 回环、标准 SDK 互通和 APK 静态检查写成真机通过。系统选择器、密钥库、后台调度和物理出纸按[真机清单](../../../docs/ARCHITECTURE.md#真机验收)另记。

## 打包资产

- `tests/package.py` 检查 `app/src/main/assets` 与 APK 内资产的逐字节一致、关键资产清单、`index.html` 引用、符号/权限/SDK 等。新增或改名关键 JS/CSS/图像资源必须同步它的列表和断言；不要通过删除断言来让构建通过。
- `scripts/build.sh` 会把 assets 直接打进 APK；名字大小写、中文路径、缺失许可证都要在提交前确认。

## 禁止与必须

- 禁止：`innerHTML/outerHTML/insertAdjacentHTML`、`eval`/`new Function`、`document.write`、外部网络请求、动态 import、未校验的 URL 跳转、把 Key 或用户内容写进日志/DOM 属性/URL、`alert()`、用测试专用分支改变生产逻辑、在测试里跳过 CSP/离线检查。
- 必须：新逻辑有对应测试、边界情况（超限/畸形/取消/失败）有断言；用户内容用 `textContent`；所有状态写盘检查返回值；失败显示固定中文提示并保持旧状态；DOM id 唯一。
- 必须：保持 `index.html` 的 CSP 不变；新增样式放功能 CSS；新增图标放 symbol；页面可达、可滚动、可键盘/触屏操作。
- 性能：交互响应不依赖定时器轮询；画布重绘走现有 paint 路径；避免每次输入触发全图重编/写盘；大图/大 JSON 只在后台原生处理，前端不阻塞主线程。

## 提交前

- [ ] `bash scripts/test.sh` 通过（注明是否缺 Playwright/Chromium 等环境依赖）。
- [ ] 新文件已加入 `index.html`、测试列表和必要的 `tests/package.py` 清单。
- [ ] 六视口导航/溢出检查通过；新功能至少手动走一遍成功、失败、取消、重复点击。
- [ ] 没有新的外部请求、未附许可证依赖、内联脚本/事件、`innerHTML` 或日志泄漏。
