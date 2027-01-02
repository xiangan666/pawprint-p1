# WebView 界面层开发规范

> 适用：`app/src/main/assets/`（HTML/CSS/JS/图标）。原生 Android 层见 [`../backend/index.md`](../backend/index.md)。

## 概览

- 纯 HTML + CSS + 浏览器原生 JS：没有构建、转译、包管理、框架或运行时依赖；`index.html` 按顺序用 `<script defer>` 加载全部脚本，`studio.js` 最后启动应用。
- 单页应用：底部 5 个 `[data-tab]` 页面（`edit`、`styles`、`print`、`shelf`、`settings`），弹层集中在 `index.html` 的 `.sheetBody`；每页只显示一个 `[data-page]`。
- 数据都在本机：`shelf.js` + 原生 `ShelfFiles`（测试时退回 `localStorage`），没有服务端状态。唯一联网经原生桥（AI、更新、搜索）。
- 界面与文档使用简体中文。视觉基调：奶油底、莓红强调色、圆角、手绘感图标（内联 SVG symbol）；新增界面沿用现有 token/组件，不引入外部 UI 库或网络字体。

## 开始前

- [ ] 读 [`directory-structure.md`](./directory-structure.md) 和 [`javascript-conventions.md`](./javascript-conventions.md)。
- [ ] 改编辑/渲染/打印/校准先读 [`canvas-and-print.md`](./canvas-and-print.md)；改保存/同步先读 [`state-management.md`](./state-management.md)；改导入/AI 先读 [`type-safety.md`](./type-safety.md) 和 [`ai-assistant.md`](./ai-assistant.md)。
- [ ] 在 `tests/` 找到对应 Node/Playwright 测试；界面至少手动检查 320×620 与 393×852。
- [ ] 先读 `docs/ARCHITECTURE.md` 中对应的数据/流程章节。

## 规范索引

| 文件 | 内容 |
|---|---|
| [directory-structure.md](./directory-structure.md) | 资源布局、脚本加载顺序、样式拆分 |
| [javascript-conventions.md](./javascript-conventions.md) | IIFE/全局对象、依赖注入、DOM、异步与错误约定 |
| [ui-guidelines.md](./ui-guidelines.md) | 页面/弹层/按钮/图标/CSS/无障碍与响应式 |
| [canvas-and-print.md](./canvas-and-print.md) | 设计模型、单位、编辑、渲染、队列、校准与间隙测量 |
| [state-management.md](./state-management.md) | 草稿与已保存、存储提交、请求/代次、页面生命周期 |
| [type-safety.md](./type-safety.md) | 无 TS 的运行时校验、导入/恢复、AI 协议边界 |
| [ai-assistant.md](./ai-assistant.md) | 聊天状态、上下文压缩、建议/工坊、AI 自主模式 |
| [quality-guidelines.md](./quality-guidelines.md) | 测试、CSP/离线、打包资产检查、代码审查 |

## 质量门槛

- [ ] `bash scripts/test.sh` 通过；新增 JS 测试加入运行列表。
- [ ] 新脚本/样式已加入 `index.html`，新关键资产已加入 `tests/package.py` 的清单与引用断言；CSP 不变。
- [ ] 任何改动不产生外部网络请求；不引入未附许可证的第三方代码。
- [ ] Playwright 检查在 320×640、360×720、393×852、428×870、850×460、1152×780 视口下无横向溢出、底部导航可达、所有 tab 正常。
- [ ] 破坏性操作有确认，失败有固定中文提示；不静默吞错，不用 `innerHTML`/`eval`。
