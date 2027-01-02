# 界面与交互规范

## 页面与导航

- 一个 `[data-page]` 对应一个 tab。切换用 `hidden` 属性（不要用 `display:none` 写死）；当前 tab 设置 `aria-current="page"`，重复点击当前 tab 不应切走（`studio.js` 的 `changeTab` 负责）。
- 底部导航是 `[data-tab]` 按钮；新增 tab 要同步 `index.html`、`studio.js`、`test/studio.cjs` 的 tab 列表、视口测试与无障碍标签。
- 弹层统一用 `index.html` 里的 `.sheetBody` 与 `showSheet/closeSheet`（标题、遮罩、关闭按钮、焦点归还由组合根处理）。关闭弹层必须清理它启动的请求/定时器；不要在弹层关闭后还在更新 DOM。
- 破坏性/批量/高浓度操作走 `confirmAction(...)`（或明确弹层确认）；用户取消不得产生副作用。普通流程不用浏览器原生 `alert()`；确需原生 `confirm` 的旧代码（如放弃未保存修改）保持最小范围。

## 元素与 CSS

- 基础样式在 `studio.css`：用 `:root` 自定义属性（字体、圆角、颜色等）与现有 class，不写全局标签重设。功能样式放各自 CSS，遮罩/层叠上下文用现有变量。
- 可点击元素用 `<button type="button">` 或带 `role` + 键盘处理的元素；每个按钮有可读文字或 `aria-label`。开关/切换用 `aria-pressed`（如画布标签、模式按钮），表单控件有 `<label>` 或 `aria-label`，错误用 `aria-invalid`。
- 图标用 index.html 里的 `<symbol>` + `icon(name)`，新图标加 symbol（含 `viewBox`、`aria-hidden="true"`）；不要堆内联 SVG 或图片替代可交互文字。
- 触控目标足够大（现有导航/主按钮接近或超过 40px），保留 `:focus-visible` 样式；不要禁用页面缩放（viewport 设置已固定）。文本选择与长按不被意外阻止，键盘输入框不触发全局快捷键。
- 空状态、加载中、失败都要有明确文字；不要只靠颜色区分对错（同时给文字/`aria-*`）。操作成功用短 toast，需要用户处理的失败用持久错误/警告（如存储读取失败）。
- 画布/预览等大区域用 canvas 或现有 DOM 结构，避免为每个像素/项目创建大 DOM；重绘走现有 `paint`/`render`，不在滚动/拖拽事件里做布局读写交错。

## 响应式与主题

- 必须支持 320×620、360×720、393×852、428×870、850×460、1152×780：内容横向不溢出；短屏在面板内滚动，不钻到底部导航后面；打印页与底部导航不重叠。
- 用现有断点/弹性布局，不硬编码视口高度；`safe-area-inset-*` 已用于贴边内容，新增固定栏要保留。
- AI/Ubuntu 部分有 `prefers-color-scheme: dark` 的局部变量（`assistant.css`、`control.css`）；新增面板沿用这一机制，保持文字与背景对比。不要给整个应用另起一套暗色主题而不检查其他页面。
- 动画克制且可被 `prefers-reduced-motion` 降级（若有新增过渡/动画）；不要用无限动画干扰操作。

## 文案与反馈

- 全部用户可见文字用简体中文；按钮用动词短语（“保存”“打印 2 张”“停止后续打印”），错误说明“发生了什么 + 怎么办”，不暴露堆栈、内部 id、JSON、路径或供应商原文。
- 使用现有 `toast`、`note`、`confirmAction`、`showSheet`，保持同一状态只有一处错误显示；不要同时 toast + 屏幕弹窗重复报错。
- 界面状态必须如实：未保存显示“未保存/草稿”；打印/下载未收到回执显示“未知，请核对”，不能显示成功；文件/数据保存失败不能更新为已保存。
