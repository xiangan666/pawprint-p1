# 打印链路规范

涉及 `LabelSpec`、`P1Printer`、`PrinterBattery`、`PrinterLink`、`CalibrationPhoto`，以及前端 `queue.js`、`label.js`、`raster.js`、`calibration.js`。核心目标：只打印用户确认的那一张，成功以设备回执为准，失败不重复出纸。

## 规格（`LabelSpec`，页面显示为 1-based，SDK 用 0-based）

- 机器：德佟印立方 P1，8 点/mm（203 dpi）。尺寸参数单位 mm，内部转为打印点。
- `w` 30–48 mm、`h` 20–60 mm、`copies` 1–20、`density` 1–15（`light` 时上限 6）、`speed` 1–5、`gap100` 0–1000（0.01 mm）、`shiftDots` −24–24。越界抛 `IllegalArgumentException("参数不在 P1 范围内")`，不要静默钳位。
- `LabelSpec.probe(w,h)`：1 张、浓度 4、速度 1、间隙 0、无偏移、`testOnly`。`LabelSpec.target(w,h,gap100)`：A/B 和 V 每次 1 张、浓度 6、速度 1、SDK 偏移为零。A/B 不套旧补偿；V 在点阵中验证当前档案。三者均不携带用户设计。
- 送入打印的位图必须正好是 `w*8 × h*8` 点，并已设 `Bitmap.DENSITY_NONE`。`MainActivity.output` 先 `inJustDecodeBounds` 校验尺寸和 `image/png`；`P1Printer` 提交前再校验一次。

## 任务身份与回执

- 回执：`result` 事件带 `job/session/pageKey/ok/message`。只有这些字段与请求一致、且是当前 epoch、设备仍就绪时才可视为成功；`ok=false` 的 message 是固定提示。活动链接的回执必须来自仍待处理任务的 `PAGE_KEY`。
- `queue.js` 队列和 MCP 单页、试印使用负数 `job=-serial`，`pageKey=-2*job`（正偶数）；普通非队列单页传 `job=pageKey=0`，A/B 与 V 用正数 `job`。不要自创新编号规则，也不要重放已提交的任务。
- `session` 表示一次连接会话，`epoch` 表示应用前后台/暂停代次；任一变化、应用不在前台、已有任务在打印、设备离线或帧尺寸/DPI/宽度不匹配，都必须拒绝提交并回“未提交”的固定提示，而不是排队后暗自打印。
- 同一时间只允许一个打印任务。`queue.js` 必须等上一页成功回执及随后匹配的就绪状态才发下一页，失败立即停止。超时基线为 `41000 + 14000*copies` ms，超时只提示核对出纸，不自动重试。手动单页不单因浓度确认；多页、重墨、AI 或 MCP 出纸仍需本机确认。
- 断连：最多 3 次“未看到打开”才判定丢失；仅对之前成功打开过的连接重连；退避 1.5s/3s/6s，最多 3 次，60s 内有新连接则清零（`PrinterLink`）。重连期间不重发任何任务。
- `calibrationPrint` 只接受 `kind=A/B`，先 A 后 B；`verificationPrint` 只接受 `kind=V`。V 成功并重新就绪后才收左右读数；身份、纸型或档案改变时作废。`CalibrationPhoto` 选图后只在约定请求下处理。

## 数据与导出

- 打印 PNG 由前端渲染（`label.js`/`raster.js`）并校验；原生不替前端排版，也不改写设计数据。改渲染逻辑时以打印点尺寸与最终 PNG 为准，不要按 CSS 像素换算。
- 导出（`export`）与打印共用 PNG 校验；文件名会去掉 `[^a-zA-Z0-9一-龥._-]` 并加 `标签-` 前缀；同一时间只挂起一次导出（`exportBytes`），用户取消/失败后清理。
- 大 PNG/JSON 不要在主线程解析；`post` 的上限和大包分流见 `webview-bridge.md`。

## 检查单

- [ ] 改动 `LabelSpec`、PNG 校验或打印提交条件：跑 `tests/LabelSpecTest.java`、`tests/PrinterLinkTest.java`，并补越界/尺寸/身份不匹配用例。
- [ ] 改动队列/等待逻辑：用 Playwright 模拟回执、超时、断连、取消，断言不会发第二次 pending 任务。
- [ ] A/B 和试印不带旧偏移，V 只验证当前纸型的档案，三者不夹带设计内容。验 `tests/centering.cjs`、`tests/mcp.cjs` 及错序、重放和过期回执。
- [ ] 日志只记录阶段、job/pageKey、耗时、固定错误；不要记录标签内容或设备 MAC。
