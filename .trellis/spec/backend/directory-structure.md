# 原生层目录与职责

## 目录布局

| 路径 | 作用 |
|---|---|
| `app/src/main/java/net/pawprint/p1/` | 全部 Java 类，同一包平铺，无子包 |
| `MainActivity.java` | 唯一 Activity：WebView 宿主、`AppBridge`、页面初始化、系统回调（选图/选模板/导出/安装/导出日志）、各桥的组装与销毁 |
| `AiBridge.java`、`McpBridge.java`、`AppUpdates.java`、`P1Printer.java` | 功能桥：通过各自回调把事件送回 `MainActivity`，不跨页面代次交付 |
| 纯 Java 规则类 | `LabelSpec`、`PrinterLink`、`AiModel`、`AiResponse`、`AiProfiles`、`AiVaultUpgrade`、`AiDocument`、`AiRelay`、`AiSearch`、`McpJson`、`McpServer`、`McpCalls`、`UpdateDownload`、`TagUpdates`、`UpdateFiles`、`TemplateFile`、`ApkIdentity`、`ShelfFiles`、`MaintenanceLog`，不依赖 Android，可脱离 SDK 编译测试 |
| 系统适配类 | `AiStore`、`AiPdf`、`PrinterBattery`、`CalibrationPhoto`、`UpdateFileProvider` 等，负责 Android API 适配 |
| `app/src/main/assets/` | WebView 的全部页面、脚本、样式、字体和图标；规范见 `../frontend/` |
| `app/src/main/res/` | 主题、颜色、图标 |
| `app/libs/` | 打印 SDK，由 `scripts/fetch-sdk.py` 获取，`.gitignore` 已排除，不要提交 |
| `tests/` | 纯 Java 测试（同包、普通 `main`）+ Node/Playwright 界面测试；不使用 JUnit |
| `scripts/` | `build.sh`、`test.sh`、`fetch-sdk.py` |
| `docs/ARCHITECTURE.md` | 数据格式、协议、关键不变量；改行为前先核对 |

## 放置规则

- 先找现有类扩展，不要为单个 action 另起桥。新增原生能力加到 `AppBridge` 或对应功能桥，并遵守 `webview-bridge.md`。
- 规则与 Android 外壳分开。能在纯 Java 里验证的逻辑（区间、协议解析、校验、文件名、长度上限）放到上表的纯 Java 类，并在 `tests/` 写单测；依赖 `Context`/`Handler`/`WebView` 的适配留在桥或 MainActivity。
- 纯 Java 类只能使用 JDK 和包内纯 Java 类，不能 import `android.*` 或 `org.json`，否则无法被 `scripts/test.sh` 的不带 SDK 的 `javac` 编译。
- 数据 schema 仍归前端 JS 所有（`shelf.js`、`design.js`、`ai-ops.js`）。原生只校验自己动手前必需的字段，不要把 JS 的完整 schema 复制到 Java。
- 新增后台线程、定时器或 `Handler` 只能属于持有生命周期的一方；`MainActivity` 负责销毁，桥必须在 `close()`/`reset()` 里清理。不要把 Activity 或 Bridge 存入静态字段。
- 新文件命名跟随现有类：`XxxBridge`、`XxxTest`、`XxxSpec` 等；测试放 `tests/` 根目录。
- 注释只在解释不直观的约束或历史原因时写（例如“为什么必须抵消簇大小”），并保持简短；不要写逐行注释。
