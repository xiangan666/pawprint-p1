# 爪印工坊 · PawPrint P1

[![编辑器与标签测试](https://github.com/xiangan666/pawprint-p1/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangan666/pawprint-p1/actions/workflows/ci.yml)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-388675)](https://github.com/xiangan666/pawprint-p1/releases/latest)

**[下载 Android 安装包](https://github.com/xiangan666/pawprint-p1/releases/download/v1.0.0/PawPrint-P1-v1.0.0.apk)** · [版本与校验文件](https://github.com/xiangan666/pawprint-p1/releases/tag/v1.0.0)

给德佟印立方 P1 用的离线资产标签编辑器。小橘猫负责看着出纸，你负责填好资产编号。连接后点一次「一键打印」，通过厂商 Android LPAPI 直接发送，不需要微打、账号或网络。

<p align="center">
  <img src="docs/editor.png" width="31%" alt="填写资产资料，实时预览黑白标签">
  <img src="docs/templates.png" width="31%" alt="切换猫咪工牌、经典表格、条码档案、简约大字">
  <img src="docs/settings.png" width="31%" alt="设置浓度、速度、纸张和偏移">
</p>

截图取自离线编辑器，资料均为示例。已验证安装包签名、编辑流程与数字样张识读；尚未在实体手机与 P1 上完成连接或走纸测试。

## 打印第一张标签

1. 在 Android 8.0 或以上手机安装 APK，使用更新过的 Android 系统 WebView。装好不干胶标签纸，打开 P1，断开微打等应用对打印机的连接。
2. 量一张标签的**实际宽和高**，不含底纸和相邻标签间隙。点预览左上角选尺寸。48 mm 是最大打印宽度，默认 48 × 30 mm 是可改的示例，不代表机器自动识别了纸张。
3. 填入资产名称、编号，选填部门、保管人、位置。点「标签样式」换版式。二维码默认编码资产编号，也可自填文字或链接；Code 128 编码的是编号本身。
4. 点右上角「连接 P1」，允许蓝牙相关权限，选择自己那台 P1。连接本身不会出纸。看到「已连接」后保留 **1 张**，再点「一键打印」。
5. 先扫码核对编号和纸张边界，再加印。若黑色粘连，适当降低浓度。若图案左右偏移，到「打印设置」按 0.25 mm 微调。

| 项目 | 出厂示例 / 应用默认值 | 注意事项 |
|---|---|---|
| 打印头 | 203 DPI，384 点 | 每毫米 8 点，48 × 30 mm 对应 384 × 240 点 |
| 单张标签 | 48 × 30 mm | 宽 30–48 mm，高 20–60 mm，支持整数毫米自定义 |
| 不干胶间隙 | 3.00 mm | 对照实际相邻标签间距，不计入标签高度 |
| 浓度 / 速度 | 15 / 1 | 界面从 1 开始，LPAPI 使用 14 / 0 |
| 份数 | 1–20 张 | 多份印相同内容。「编号 +1」只调整当前草稿末尾数字，保留前导零 |

## 保存、重印和导出

- 草稿随编辑自动保存在本机。点底部「保存」加入标签夹；右上角文件夹可检索、打开、删除。编号相同会先询问是否更新。最多保存 100 条。
- 点击纸面放大，选择「保存 PNG 图片」，通过系统文件选择器导出。导出和蓝牙打印共用同一张纯黑白位图；小橘猫、格纹和按钮不进入纸面。
- 应用不申请 `INTERNET` 权限，不写入设备白名单，不上传资产数据。卸载或清除数据会移除本机草稿及标签夹，重要资料请另行保管。

## 排查连接和出纸问题

| 情况 | 怎么做 |
|---|---|
| 搜不到 P1 | 唤醒打印机，关闭占用蓝牙的应用。Android 12+ 允许「附近的设备」；旧系统按提示允许位置并打开定位。也可以在系统设置先配对，再回来搜索。 |
| 搜到两条同名设备 | 同一台机器可能同时提供已配对和 BLE 入口。先试一个，连接失败后换另一个，不要同时打开两个应用。 |
| 缺纸、开盖或温度异常 | 处理设备提示再试。若显示超时或中途断开，先看有没有出纸，避免重复打印。应用不会自动重发。 |
| 二维码过密或文字太长 | 缩短自定义内容、删减选填项或改用大尺寸。条形码使用英文、数字和英文符号；中文编号请选二维码模板。 |
| 安卓提示签名不一致 | 自行构建的包与正式版使用不同签名。先保留重要资料，再决定是否切换；不要直接清除数据。 |

## 从源码构建

在 Linux 上准备 JDK 17、Python 3、`zip`，以及 Android SDK Platform 35 和 Build Tools 35.0.0。设置 `ANDROID_HOME` 指向本机 SDK，在仓库根目录运行：

```bash
bash scripts/build.sh
```

构建脚本从[德佟 SDK 下载页](https://thanmore.net/#/sdk/detail?sdkID=16BC0F46-ACC4-4EBB-9340-47328936E779)对应地址获取 Android V2.2.20261021，核验 ZIP、JAR 两个 SHA-256。也可手动把同一版本的 `LPAPI-2026-10-21-R.jar` 放入 `app/libs/` 后离线构建。仓库不附带独立的厂商 SDK。

首次运行在用户私有目录 `~/.local/share/pawprint-p1/` 创建独立签名材料。可通过 `PAW_KEY_DIR` 指定其他私有位置。请妥善备份，勿提交仓库。安装包输出到 `build/PawPrint-P1-v1.0.0.apk`，脚本自动检查对齐、签名及包中实际资源。

ARM64 Linux 也可以在 `PATH` 放置本机可运行的 `aapt2`、`apksigner`、`zipalign`，并用 `ANDROID_JAR` 指定编译平台、`RESOURCE_JAR` 指定资源链接平台、`R8_JAR` 指定含 D8 的 Google R8 工具。当前本地构建使用 Android 35 API、Android 34 兼容资源表和 D8 8.7.18，目标 API 为 35。

## 测试与开发

```bash
bash scripts/test.sh
```

需要 JDK 17、Node.js 20+、npm、Chromium 运行依赖及中文字体。脚本在临时目录安装测试工具，不向应用添加联网依赖。测试会用 jsQR 和 ZXing 从完整标签读取编码，覆盖 8 种纸张、4 套版式、6 种屏幕及模拟连接与打印结果。实体打印验收请按[验收步骤](docs/ARCHITECTURE.md#真机验收)操作。

参阅[架构说明](docs/ARCHITECTURE.md)、[第三方组件](THIRD_PARTY_NOTICES.md)、[贡献方式](CONTRIBUTING.md)和[版本记录](CHANGELOG.md)。
