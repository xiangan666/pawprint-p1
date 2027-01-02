# 原生 Android 层开发规范

> 适用：`app/src/main/java/net/pawprint/p1/`、`app/src/main/AndroidManifest.xml`、`scripts/`、`tests/*.java`。WebView 界面见 [`../frontend/index.md`](../frontend/index.md)。

## 项目概览

爪印工坊 PawPrint P1 是给德佟印立方 P1 蓝牙标签机使用的 Android 应用。界面、画布数据和导入导出格式都在本地 WebView（`app/src/main/assets/`）里；原生层负责 Android 能力、输入校验、文件存储、BLE 打印、更新安装、AI 中转和 Ubuntu/Termux 集成。

- 单模块、无 Gradle、无应用层第三方 Java 依赖；唯一原生库是 `scripts/fetch-sdk.py` 下载到 `app/libs/` 的打印 SDK，不入库。
- minSdk 26 / targetSdk 35，Java 语言级别 8（`javac --release 8`）。
- 构建：`bash scripts/build.sh`，需要 `ANDROID_HOME`/`ANDROID_JAR`、JDK 17、Build Tools 35.0.0；产出 `build/PawPrint-P1-v<version>.apk` 和 `.apk.sha256`。
- 测试：`bash scripts/test.sh`，包含纯 Java 单测和 Playwright 界面测试。CI 只跑这个脚本。
- 用户可见文案、文档、`CHANGELOG.md`、提交说明用简体中文。

## 开始前

- [ ] 先读 [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md) 中与改动相关的章节。
- [ ] 任何 JS ↔ 原生协议改动先读 [`webview-bridge.md`](./webview-bridge.md)。
- [ ] 按主题读下面的规范；存储、错误、日志、网络、AI、打印是最容易出现隐式不变量的地方。
- [ ] 找出对应测试（`tests/`）并先看它断言了什么。
- [ ] `git status`，不要覆盖工作区里已有的未提交改动。

## 规范索引

| 文件 | 内容 |
|---|---|
| [directory-structure.md](./directory-structure.md) | 类与资源布局、职责边界、测试落点 |
| [webview-bridge.md](./webview-bridge.md) | `PawAndroid` 桥、事件、请求/页面代次、线程模型 |
| [storage-guidelines.md](./storage-guidelines.md) | 无数据库的文件持久化、ShelfFiles、原子写、迁移 |
| [error-handling.md](./error-handling.md) | 失败返回、回滚、未知结果 |
| [logging-guidelines.md](./logging-guidelines.md) | MaintenanceLog 白名单与隐私红线 |
| [networking-security.md](./networking-security.md) | 出网边界、WebView/Manifest 安全、更新校验 |
| [ai-guidelines.md](./ai-guidelines.md) | AI 配置密文、原生编辑、中转协议与取消 |
| [print-guidelines.md](./print-guidelines.md) | 标签规格、PNG 校验、任务身份、回执 |
| [ubuntu-workspace.md](./ubuntu-workspace.md) | Termux 桥与文件操作约束 |
| [quality-guidelines.md](./quality-guidelines.md) | 构建、测试、打包检查、版本号同步 |

## 质量门槛

- [ ] `bash scripts/test.sh` 通过。新增 Java 测试类要同时加入脚本里的 `javac` 列表和 `java …Test` 运行行；新增 Node 测试要加入运行列表。
- [ ] 能装 Android SDK 时再跑 `bash scripts/build.sh`；`tests/package.py` 会核对版本、资产、权限和关键符号。
- [ ] 不新增 `android.util.Log`、`System.out/err`、堆栈、密钥或用户内容日志。
- [ ] 版本变更同步 `AndroidManifest.xml`、`scripts/build.sh` 的产物名、`tests/package.py`、`P1Printer` 的追踪前缀、`README.md`、`CHANGELOG.md`。
