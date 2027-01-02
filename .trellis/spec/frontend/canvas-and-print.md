# 画布、渲染与打印（前端）

## 坐标与编辑

- `PawDesign.blank(w,h)` 返回 `{v:2,w,h,items:[]}`。纸张宽 30–48、高 20–60，单位为整数毫米。图层坐标和尺寸是整数打印点（8 点/mm，203 dpi），左上原点，`turn` 为 0–3 个四分之一圈，`w/h` 始终表示可见框。二维码必须为正方形，码区和留白不可被遮挡。
- 最多 12 张画布，每张最多 `PawDesign.limit`（80）层。用 `PawDesign.copy` 拷贝图层，图像和笔迹数据按不可变值共享。`locked`、`hidden` 与 `group` 约束在编辑器、AI 和 MCP 一致；`bind` 关联的字段更新须传播。重用 `fit`、`resize`、`bounds`、`scaleGroup`，不要只调整组内第一层。
- `boards.list()` 是编辑副本；`boards.state()` 是已保存页。`boards.applyAI(changes,version)` 原子应用同一版本的候选，只改稿，可撤销，不隐式保存。发布打印页用 `boards.commit()`，写失败保留编辑副本和旧打印页。详见[状态管理](./state-management.md)。

## 从编辑稿到打印点阵

1. 编辑时保留独立图层，预览、PNG 导出和出纸由 `studio.js` 的 `draw`、`prepare` 复用 `PawRaster.render(canvas,label,cfg)`，不截取缩放后的 DOM。`payloadFor` 生成无 `data:` 前缀的 PNG，宽高严格为 `w*8 × h*8`。`PawCalibration.preview` 的预计纸面仅供比较，不得替代下发位图。
2. 校准后的可印区、内容缩放、微调与取整应在同一坐标变换下计算。先校验几何，再检查最终黑白点阵；空白、越界、码区被覆盖、轻印连续长黑线超过页宽 55% 等 `report.error` 均阻止出纸。单行黑点峰值超过页宽 75% 或总黑点超过页面 35% 为 `heavy`，不是浓度等级。
3. `PawRaster.safeBorders(cfg,previousDesign)` 返回候选，不改原稿。只处理接近整页的空心矩形、配对长边和相连侧边，不要把表格、背景填充、箭头或普通分隔线当外框。按最终印区上下各 **8 点** 检查，7 点有风险，8 点达标；侧边不能被裁。轻印长边必要时改错列线，锁定、混组、空间不足、新增遮挡或码区冲突则拒绝，不整体缩小所有内容。
4. AI 和 MCP 复用 `PawBorders.candidate`，传原设计时只调整发生改变的外框。旧稿打开、预览和打印不能自动重排；`borderRisk` 单独提示，点大图对比原稿和候选，应用前重新核对 `boards.version()` 与 `PawBorders.signature`。**错误示例**：在 `render` 中直接给 `e.y` 加 8，会累积位移且忽略补偿。正确流程是生成候选、重新光栅化、核对、应用到草稿、由用户保存。

## 当前画布与确认矩阵

`rangeMode` 默认 `current`。`selection(state,mode,text)` 以已保存页序为准；自选页码从 1 起，去重、升序，拒绝空项、倒序和越界。工作区版本变化或开始提交后 `resetRange()`，不要把上次的“全部”带入下一次打印。

| 条件 | `PawQueue.check(forceConfirm=false,remote=null)` 的预期 |
|---|---|
| 当前页新增、已改、切换打印目标保存失败 | `!boards.printable()` 时不得回退上次 `printId`。阻止当前页和包含它的范围；明确指定其他已保存页仍可预检 |
| 手动单页，非重墨，设备就绪 | 浓度 10、11、15 均不单独弹窗；多画布中只选一页也是单页。份数不是页数 |
| 选中多页或任何一页重墨 | 先预检整批，任一页失败全部不发；展示页名、尺寸、份数及警告后本机确认 |
| AI 或 MCP 请求出纸 | 强制本机确认。MCP 的 `check(true,c.track)` 只返回待确认计划，获批后才调 `start()`；试印、A/B、V 也不得免确认 |

## 队列与回执

- 在 `start` 前核对页面可见、设备就绪、`session/epoch`、画布版本、已保存页引用与 `printId`、范围修订和份数。远程还要核对 `remote.valid()`。冻结每页点阵、纸型和参数，不能边打边读编辑稿。
- 手动单画布普通直印用 `job=pageKey=0`。多画布任务和 MCP 单页也走队列：负 `job`、`pageKey=-2*job`。先收匹配 `session/job/pageKey` 的成功 `result`，再收匹配的就绪 `state`；错序、重复、失败、掉线、切后台不能推进。连接代次用于提交许可，不以设备名代替。
- 每页等待 `41000 + 14000*copies` ms。定时器可能暂停，处理回执时也查截止时间。超时发 `sync`、提示核对出纸；停止只阻止后续页，已提交页不能撤回或自动重发。MCP `submitted` 不等于 `completed`。

## 校准与间隙

- `stock()` 按 `w×h` 的 `WxH` 字符串分档。`{x,y,pw,ph}` 为四个整数点；`PawCalibration.geometry` 求以实测中心对称、受印头和纸面共同限制的偶数可印区。`alignedWith` 不匹配时重置旧位置；有档案时硬件 `shiftDots=0`，不能二次补偿。`commitProfile` 写失败恢复旧档案和配置，成功才记录撤销快照。
- A、B 使用正 `job`，不带原设计或旧偏移；A 成功且设备重新就绪后才发 B。按 `detect(frame,w,h,true,expected)` 识别样张，`combine(a,b)` 检查身份和几何，一致性按未取整的 `precise` 测量比较，两轴各不得相差超过 4 点（0.5 mm）。先平均再对正负半点对称量化，不从两份已取整结果再求均值。旧单张仅从同一向导显式导入，不能冒充 A 或 B。
- V 为单独的已补偿测量框，必须有当前档案。`verification(canvas,w,h,profile)` 返回 `{margin}`（毫米），不要硬编码总留白。匹配回执后量左右纸边到框外沿，`recheck(w,h,profile,left,right)` 返回**新绝对档案**。总留白与 `2*margin` 相差不得超过 0.5 mm；左右差超过 4 mm 拒绝。正常 2 mm 边距下，左/右 `3/1`、`1/3`、`2/2` mm 对应 `x` 改变 `-8`、`+8`、`0` 点，其他三项不变。禁止重复应用，切纸、换档或过期要重验。
- `gap100` 单位为 0.01 mm。`gap-panel.js` 以请求号、上下文和 120 秒期限保护选择器，`PawGap.measure` 只给候选，确认后才提交。不得把间隙测量和定位校准互相替代。

## 最低回归

运行 `bash scripts/test.sh`。`tests/studio.cjs` 含几何、浓度、校准照片与笔迹，`tests/centering.cjs` 查 V、写失败和撤销，`tests/gap*.cjs` 查间隙，`tests/workspace.cjs` 和 `tests/mcp.cjs` 查范围、授权及回执。`tests/borders.cjs`、`tests/symbols.cjs` 要验证真实 PNG 上下留白、旋转缩放连通性及扫码，不能只断言图层位置。纸张波动与实印按[现场步骤](../../../docs/ARCHITECTURE.md#真机验收)另记。
