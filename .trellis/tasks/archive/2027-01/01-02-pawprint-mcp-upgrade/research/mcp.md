# 同机 MCP 服务与工坊接口盘点

## 传输与安全依据

- 参考 [MCP 2025-11-25 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)。使用同一路径处理 HTTP 请求，支持 JSON 响应而不要求客户端先建 SSE；通知接受后返回 202，不提供主动消息流时 GET 返回 405。校验 Origin、限制环回地址、认证，分清会话标识与凭据。不要把环回监听视为只有本应用能连接。
- 当前应用 `AndroidManifest.xml:8,18-22` 已有网络权限，WebView 禁明文、禁连接；`MainActivity.java:798-844` 在前后台切换控制打印、AI 与更新。新端点只在原生层接收已经授权的消息，不增加浏览器网络权限，不导出组件，不引入保活前台服务。主线程不可阻塞等待客户端。

## 工坊与数据边界

- `app/src/main/assets/ai-ops.js:60-85` 已有受限的图层快照，图像源和画笔原始笔迹不随摘要返回。`boards.js:46-64,168-213` 管理编辑稿、已保存版本、撤销和预览。稳定画布标识搭配修订号，不能仅用图层序号重放旧操作。
- `studio-ai.js:105-252` 存在设置、模板、元素、标签、设备、范围、诊断等受控操作，但部分依赖会话文本或 DOM。`studio.js:179-214` 提供实用操作和保存路径。MCP 不伪造提示词、不泛化为远程点击或任意桥调用，按域提取共享函数，区分已生效、已请求、待用户和失败。
- `queue.js:59-109` 的强制确认必须保留给助手和 MCP，不能因手动单页简化而取消。`studio.js:185-189` 已有强制确认入口。系统文件选择、权限、蓝牙、校准和更新继续遵守应用生命周期。
- `AndroidManifest.xml:10-11,21`、`MainActivity.java:798-838`、`ai-panel.js:28,173,288,352`、`studio.js:136,235,1046`、`scripts/test.sh:7-10` 是原 Ubuntu 链路的主要切点，不应将其改成外部命令 MCP。

相关规范：`.trellis/spec/backend/webview-bridge.md`、`.trellis/spec/backend/networking-security.md`、`.trellis/spec/backend/logging-guidelines.md`、`.trellis/spec/frontend/ai-assistant.md`。参考标准不能替代在目标手机上用真实 MCP 客户端联调。
