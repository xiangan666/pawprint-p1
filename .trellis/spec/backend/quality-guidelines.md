# 构建、测试与质量

## 构建

- `bash scripts/build.sh`：要求 `ANDROID_HOME`（或 `ANDROID_JAR`）、JDK 17、Build Tools 35.0.0；`scripts/fetch-sdk.py` 取得 LPAPI，`aapt2` 编译/链接资源（minSdk 26、target 35）→ `javac --release 8 -encoding UTF-8` → `d8` → 打包 → `zipalign` → `apksigner` → `tests/package.py` → 写 `.apk.sha256`。
- 无 Gradle、无 AndroidX/Kotlin；不要新增构建系统或依赖管理。新 Java 文件会被 `app/src/main/java/net/pawprint/p1/*.java` 自动编译；放到子包会漏编。`RESOURCE_JAR` 默认等于 `ANDROID_JAR`，仅供 `aapt2` 链接；若因工具兼容性单独指定，记录差异并保留原平台编译类路径。
- 签名密钥在 `$PAW_KEY_DIR`（默认 `~/.local/share/pawprint-p1`），不在仓库和公共存储；不要把 `app.p12`、`key.pass`、`.env` 或任何密钥提交。需要自定义签名目录时设置 `PAW_KEY_DIR`。
- 默认 `bash scripts/build.sh` 构建正式版，签名前检查既有配置，验签时比对 1.6.0 起的正式证书 SHA-256。缺少配置或签名不符就停止，不用个人签名替代。`PAW_BUILD_KIND=personal` 仅用于独立开发，`unsigned` 仅验包，均不得作为正式包交付。1.5.0 及更早版本与新证书不兼容，不能以数据迁移测试代替 Android 覆盖安装验收。
- 构建产物名与版本当前硬编码在 `scripts/build.sh`（正式版 `build/PawPrint-P1-v1.6.1.apk`）。发布时必须与以下位置一致：
  `AndroidManifest.xml` 的 `versionCode/versionName`、`scripts/build.sh` 的产物名、`tests/package.py` 的默认路径/期望 versionCode+versionName 与打印文案、`P1Printer` 的 `P1 · <version>` 追踪前缀、`README.md`（标题/构建/下载说明）、`CHANGELOG.md`。一次提交里同步改完。

## 测试

- `bash scripts/test.sh` 是唯一测试入口：
  - 纯 Java 测试用 `javac --release 8` 编一组固定类，再用 `java net.pawprint.p1.XxxTest [临时目录]` 运行；不使用 JUnit。测试类为 `tests/XxxTest.java`，同包 `net.pawprint.p1`，自带 `main`，断言用抛 `AssertionError` 的 `check(...)`，需要磁盘时用传入的临时目录，结束清理。
  - 新增/修改被测类：把类加入 `scripts/test.sh` 的 `javac` 列表，把测试类及其运行行也加入；纯 Java 类不能 import `android.*`/`org.json`。
  - Node/Playwright 测试用 `node tests/Xxx.cjs`；脚本会在未设置 `NODE_PATH` 时临时安装 playwright/jsqr/@zxing；新增测试要加到运行列表。界面通过 `file://` 加载真实 `index.html`，用 `addInitScript` 替换 `window.PawAndroid`，不要访问真实网络。
- 新逻辑至少配一个测试；改协议、校验、存储、迁移、打印、更新时同时改对应 Java 与 Node 测试。测试不要依赖当前时间、随机数、公网或本机 Android SDK。

## 打包检查（`tests/package.py`）

- 检查 APK 的包名/versionCode/versionName、zip 完整性、`classes.dex` 必需符号、关键权限存在、禁止权限不存在、所有 assets 与源文件逐字节一致、关键资产及其引用出现在 `index.html`、CSP 含 `connect-src 'none'`、无密钥/jar/环境文件。
- 新增/改名 Java 类、原生 action/事件、资产或权限时，对照这个脚本更新断言。不要为了通过检查而放宽真实约束（尤其禁止权限和 CSP）。

## 代码风格与禁止项

- 按邻近文件风格：4 空格缩进、K&R 花括号、短方法、成员 `final` 优先、包内可见性优先；中文注释只在解释不直观的约束时写。现有文件偏紧凑的一行式写法，改动时跟随所在文件，不做无关重排/改名。
- 不要新增 `android.util.Log`、`System.out/err`、`printStackTrace`；诊断走 `MaintenanceLog` 白名单。
- 不要把异常 message、API Key、用户内容、路径、蓝牙 MAC 写入日志/界面/事件；不要为调试方便放宽 WebView/CSP/权限。
- 不要新增第二套 JS Bridge、在 UI 线程做 I/O/网络、在静态字段保存用户数据、在桥外直接回调 WebView、在取消后自动重试副作用操作。
- 兼容 Android 8.0（API 26）到 35：新 API 必须做版本判断并保留降级路径；Java 8 语法，不用 `var`、record、switch 表达式。

## 提交前检查

- [ ] `git diff` 只包含本任务改动，没有构建产物、SDK jar、密钥或临时文件。
- [ ] `bash scripts/test.sh` 通过；新增测试已加入入口；说明环境限制（如无 Android SDK）。
- [ ] 版本/文档/打包检查同步（涉及版本时）。
- [ ] 日志、错误文案、权限、WebView 边界没有回退。
