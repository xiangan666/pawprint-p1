# 网络、WebView 与安全边界

## Manifest 与权限

- 现有权限只有：`INTERNET`、`REQUEST_INSTALL_PACKAGES`、`com.termux.permission.RUN_COMMAND`，以及蓝牙旧版（≤API 30）和新版（`BLUETOOTH_CONNECT/SCAN`）权限。`allowBackup="false"`、`usesCleartextTraffic="false"`。
- 明确禁止且由 `tests/package.py` 检查：`READ_EXTERNAL_STORAGE`、`WRITE_EXTERNAL_STORAGE`、`READ_MEDIA_IMAGES`、`CAMERA`、`INSTALL_PACKAGES`、`SYSTEM_ALERT_WINDOW`。不要通过隐式系统调用绕过文件/相机权限（选图走系统选择器/`ACTION_CREATE_DOCUMENT`，照片经系统返回后转数据 URL）。
- `MainActivity` 是唯一 exported 入口；`UbuntuBridge$Receiver`、`UpdateFileProvider` 均 `exported="false"`，FileProvider 只授予临时 URI 权限。
- 新增权限/组件要先说明用途，并同步 `README.md`/`SECURITY.md`/`tests/package.py`；能用 SAF、系统 Intent 解决就不加权限。

## WebView 边界

- 只加载 `file:///android_asset/index.html`（`ORIGIN` 常量）及其子资源。设置：JS 开；文件访问、内容访问、跨文件源访问全部关；`setBlockNetworkLoads(true)`；混合内容禁止。
- 资源请求只允许 `data:image/jpeg;base64,` / `data:image/png;base64,` 与 `ORIGIN` 下不含 `..`、`%` 的路径；其他一律空响应。不要放开这个过滤或把 `content://`、外部 URL 交给 WebView。
- 所有页面导航返回 `true`（拦截）；CSP 保持 `default-src 'none'; script-src 'self' file:; style-src 'self' 'unsafe-inline' file:; img-src 'self' data: file:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`。页面本身不发网络请求，所有联网走原生并经桥回传。
- WebView 只拿到 `PawAndroid`；权限和输入校验在原生侧。JS 不能决定外部 URL、安装包地址、AI 地址或密钥。
- 控制台错误只记 assets 下文件名:行号；不要把控制台全文写入日志。

## 出网白名单

联网只允许以下原生实现的通道（均使用 HTTPS、`setInstanceFollowRedirects(false)`、显式超时与字节上限）：

| 用途 | 代码 | 约束 |
|---|---|---|
| 检查更新 | `TagUpdates` | 固定仓库 `xiangan666/pawprint-p1` 的 GitHub Releases API；只接受稳定版本 `vX.Y.Z`；不跟随 API 返回的链接，分页上限与 20s 期限 |
| 下载更新 | `UpdateDownload` | 只接受受信任 GitHub 资产主机与路径形状的重定向；校验发布页 SHA-256、大小（资产 ≤64 MiB）、包名/versionCode/签名与已安装应用一致后才安装 |
| AI 中转 | `AiRelay` | 用户配置的 HTTPS endpoint（经 `AiRelay.endpoint` 校验，无 userinfo/query/fragment/点段）；无重定向；120s 超时；请求 ≤3 MiB、回复 ≤512 KiB、历史 ≤40 条、图片 ≤12 张 |
| AI 联网搜索 | `AiRelay`/`AiSearch` | 固定 DeepSeek 搜索接口，只在普通对话使用；结果标题经 `AiSearch` 清洗，链接必须过 `safeLink` |

- 用户在原生 `AiEditor` 里配置地址、模型和 Key；前端传来的 endpoint/model 必须与已保存配置一致（`AiBridge.ask`/`AiRelay` 会比对），不能借 JS 改地址。
- Key 只放在请求头，不放进 URL；日志和错误只记阶段、耗时、状态。`AiSearch.safeLink` 只允许 HTTPS 且不含凭据/敏感查询的链接交给系统浏览器；不要用 WebView 打开。
- 任意新域名、新的下载源或放开重定向都要先改代码里的固定白名单并补测试（`TagUpdatesTest`、`UpdateDownloadTest`、`AiRelayTest`）。

## 更新与安装

- 当前版本从 `PackageManager` 读取，只提示比已安装版本新的稳定版；`UpdateDownload` 把 APK 写入 no-backup 私有目录，验证 SHA-256、大小、`ApkIdentity`（包名、versionCode、签名与当前安装一致）后，经 `FileProvider` 交给系统安装器并检查 `canRequestPackageInstalls`。
- 下载文件只读、单次使用；取消/失败/过期要删除；安装 Intent 需要 `FLAG_GRANT_READ_URI_PERMISSION` 与明确 MIME；不能尝试静默安装（无 `INSTALL_PACKAGES`）。
- 更新检查/下载/安装的状态由 `AppUpdates` 通过事件通知；用户确认和系统确认都不能省略。

## 其他

- 诊断日志与导出文件不含密钥/用户内容（详见 `logging-guidelines.md`）。导出 TXT/模板/PNG 走用户选择的 SAF 目标，不写公共目录。
- 测试：网络/校验逻辑用纯 Java 测试驱动本地数据与时间；不要为测试连接真实 GitHub 或外部 API。界面测试用模拟 `PawAndroid`，不发真实请求。
