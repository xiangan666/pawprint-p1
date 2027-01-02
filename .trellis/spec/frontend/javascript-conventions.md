# JavaScript 约定

## 模块形态

```js
/* 一句说明这个模块负责什么，以及不让它负责什么。 */
(() => {
  'use strict';
  const D=PawDesign;
  function pureRule(value){ … }
  window.PawFeature=({designer,post,toast})=>{ … }; // 有状态就导出工厂
})();
```

- 每个文件一个 IIFE，开头 `'use strict'`；不写 ES module、CommonJS、打包产物。
- 纯规则/数据模块导出 `window.PawX` 对象并在需要时 `Object.freeze`；有状态/UI 模块导出工厂，由 `studio.js` 注入依赖。新模块不要直接读 `window.PawAndroid`（现有 `studio.js`、`designer.js`、`upgrade.js` 是历史例外），也不要直接找兄弟模块，通过参数传进来。
- 共享的几何、校验、序列化函数只在 `PawDesign`、`PawPortable`、`PawExchange` 等基础模块里定义一次，其他模块复用；不要复制区间或单位换算。
- 模块级状态仅限纯缓存/常量；用户数据放实例闭包或 `boards`/`shelf`/`chat` 等持有者，避免测试间共享可变状态。

## 语法与写法

- 目标是最新 Android System WebView 的经典脚本。按现有代码使用 `const/let`、箭头函数、模板字符串、可选链 `?.` 与空值合并 `??`；不要用 JSX、装饰器、类字段、顶层 await 等需要转译的语法。
- 跟随所在文件的紧凑风格，常见为每级 2 空格、单引号、语句末尾分号；不要把无关代码重排成新风格。
- 不改变 `PawDesign.copy`/克隆语义；设计对象不要原地跨画布共享。用户可见文案直接用简体中文，错误短句要能指导下一步。
- 不使用 `eval`、`new Function`、`document.write`、`innerHTML/outerHTML/insertAdjacentHTML`；动态文本用 `textContent`，DOM 用 `make(tag,className,text)` 或 `createElement`，图标用 `icon(name)`/已有 `<symbol>`。属性用 `setAttribute`/`dataset`，不要拼 HTML。
- 不访问 `localStorage`/`sessionStorage`（测试替身和旧数据除外，见 `state-management.md`）；不发起 `fetch`/XHR/WebSocket/动态 `import()`，CSP 也会拦截。
- 不使用内联事件属性（`onclick="…"`）或内联 `<script>`；事件在模块加载/构造时绑定到元素。

## 事件与异步

- 原生请求统一用注入的 `post(action, payload)`（内部是 `native.post(JSON.stringify({action, ...payload}))`），长连接/选择器等回调由 `studio.js` 的 `window.pawEvent(evt)` 按 `type` 分发。新事件类型要在组合根接线。
- 选择器、配置、AI 等请求用正安全整数 `request`（如 `++seq`），回包核对 `type`、原请求及上下文，异步解码结束后再次核对。打印按 `session/job/pageKey` 匹配；MCP 原生调用号、客户端身份与确认单号不可互换。
- 一个动作同时只允许一个进行中请求（尤其选图、聊天文件、模板导入、导出、打印、AI），用 `busy`/ticket 防止重复提交；重复点击只提示，不重复发。取消时递减/作废旧 ticket 并通知原生。
- 异步 API 可返回 Promise 时在调用处 `then/catch`，UI 错误转成 `toast`/内联错误提示；纯规则函数用抛异常表达非法输入，由边界捕获并给固定提示。不要空 `catch`，也不要依赖 console 作为错误出口。
- 区分暂时隐藏和页面销毁。隐藏时停止后续出纸，不能丢掉系统选择器尚未返回的请求或停掉仍能响应的 MCP 普通编辑。`pagehide` 时 `mcp.js` 作废确认单。定时器可能暂停，执行副作用前还须验证时限和身份。

## 代码组织与审查

- 新增纯规则函数先写测试场景（`tests/*.cjs` 可用 `node:test` + `vm` 加载纯模块；需要 DOM 就用 Playwright）。跨模块的契约放在导出函数上，不靠隐式全局。
- 不把用户数据写进日志/错误消息/`data-*` 属性或 DOM 注释；诊断通过 `native.diagnostic(code, count)` 白名单通道。
- 删除或改动公共 `window.PawX` 名称、事件 type、action/payload 字段前，全仓搜索 `tests/` 与 `index.html`；这些属于跨层契约。
- 注释只解释“为什么”（约束、历史格式），不要逐行复述代码。
