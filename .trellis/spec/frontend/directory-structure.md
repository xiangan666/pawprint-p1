# 界面层目录与加载顺序

## 布局

全部文件平铺在 `app/src/main/assets/`，只有第三方库放 `lib/`：

| 分组 | 文件（示例，以 `index.html` 加载顺序为准） |
|---|---|
| 启动/迁移 | `upgrade.js`（最先加载，历史格式唯一导入点 + `PawUpgrade.start`）、`lib/qrcode.js`、`lib/JsBarcode.code128.min.js` |
| 校准、打印、图形 | `calibration.js`、`label.js`、`queue.js`、`pals.js`、`curios.js`、`art.js` |
| 设计、存储与模板 | `design.js`、`portable.js`、`shelf.js`、`exchange.js`、`stories.js`、`layouts.js`、`presets.js`、`raster.js` |
| 编辑与测量 | `gallery.js`、`inspector.js`、`designer.js`、`gap.js`、`gap-panel.js`、`boards.js` |
| 工坊与会话 | `ai-ops.js`、`studio-ai.js`、`chat-format.js`、`chat-memory.js`、`chat.js`、`chat-tools.js` |
| 外框与 AI 面板 | `borders.js`（手工、AI 与 MCP 共用）、`ai-studio.js`、`ai-panel.js` |
| 同机服务与启动 | `mcp-tools.js`（工具适配）、`mcp.js`（版本与确认单）、`studio.js`（组合根，最后启动） |
| 结构/样式 | `index.html`、`studio.css`（基础 token/布局/底部导航）、`designer.css`、`gallery.css`、`workspace.css`、`queue.css`、`assistant.css`、`control.css` |
| 图形 | `*.svg`（如 `peach.svg`、`orbit.svg`）与 `index.html` 内的 `<symbol id>` |

测试在 `tests/*.cjs`（Node/Playwright）和 `tests/*.java`；`tests/package.py` 维护关键资产和引用清单。

## 加载与依赖规则

- 所有脚本都是经典脚本（非 module），按依赖顺序 `<script defer src="…">`。新模块必须放在它使用的全局对象之后、`studio.js` 之前。
- 样式全部 `<link rel="stylesheet">`，`studio.css` 先加载提供公共 token。新功能一般新增一个 `<feature>.css` 并在 `index.html` 引入，不要只在一个 JS 里写内联样式。
- `window.PawX` 是模块对外的唯一全局。纯数据/规则的模块暴露冻结对象（如 `PawAiOps` 是 `Object.freeze({prepare,apply,decode})`）；需要状态的模块暴露工厂（如 `PawShelf(native)`、`PawQueue({...依赖})`）。
- `studio.js` 是组合根：创建 `PawShelf`、`PawDesign` 相关对象、各 UI 模块，注入 `post`、`toast`、`confirmAction`、`native` 等依赖。新模块不要在加载时初始化（等 `PawUpgrade.start` 完成后再构造）。
- 不新增目录、打包器、`package.json` 或依赖管理；只在规则确实需要浏览器外测试时放 `lib/` 并附许可证。

## 新文件检查单

- [ ] 新 JS/CSS 已在 `index.html` 的 `<head>`/`<body>` 按顺序引入；ID 在页面中唯一。
- [ ] 新页面结构没有重复的 `data-page`/`data-tab`；若新增 tab，必须同时处理 `studio.js` 的切换、无障碍与测试视口。
- [ ] 新资产若必须随 APK 交付，已加入 `tests/package.py` 的资产清单和 `index.html` 引用断言。
- [ ] 新增可测逻辑拆成无 DOM 的 `PawX` 模块，并加 Node 测试；DOM 交互加 Playwright 测试。
- [ ] 运行 `bash scripts/test.sh`，不引入外部网络请求或未声明的全局变量。

## 命名

- 文件：小写短横/单词，如 `chat-format.js`、`gap-panel.js`；一个功能一个文件，不建子目录。
- 全局：`PawDesign`、`PawShelf`、`PawAiOps` 等 PascalCase；模块私有函数用 camelCase。
- DOM id：camelCase 或短词（`boardTabs`、`rangeMode`）；CSS 类语义化、小写短横（`sheetBody` 是既有例外，沿用）。
- 测试文件与功能同名：`tests/ai-ops.cjs`、`tests/studio.cjs`；Java 测试 `tests/XxxTest.java`。
