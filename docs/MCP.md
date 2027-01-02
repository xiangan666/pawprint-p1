# 爪印工坊本机 MCP：从空白画布到打印回执

适用于 Android 版爪印工坊 v1.6.1（版本码 13）。**爪印工坊是服务器，DSH 等同机应用是客户端。** 可以在客户端排版、保存和预览；出纸、删除、替换编辑稿等要回到爪印工坊确认。不需要配置小爪 AI、调用模型或安装终端环境。

第一次使用，建议先走到[复核已保存页](#2-保存并复核已保存页)，不接打印机也能做到这一步。需要查参数时看[完整工具清单](#完整工具清单)。

## 开启、连接和撤权

1. 在爪印工坊打开 **设置 → 本机 MCP 服务 → 开启本机服务**。默认关闭。等页面显示已开启及地址，再点 **查看本次授权令牌 → 复制令牌**。
2. 在**同一部手机**上使用支持 Streamable HTTP、自定义请求头和会话的可信客户端。DSH 要使用手机上的本机引擎；远程主机的 `127.0.0.1` 指向远程主机自己。不要转发端口或改成局域网地址。
3. 下面是 DSH 客户端的**字段示意，不是完整安装配置**。`pawprint` 是自选服务名，`<DEMO_TOKEN>` 是虚构占位符。只在客户端的安全凭据入口填写真实令牌。若输入框已标明 Bearer，只填令牌本身；若配置完整请求头，值为 `Bearer`、一个空格和令牌。

```json
{
  "serverName": "pawprint",
  "transport": "streamable-http",
  "url": "http://127.0.0.1:19281/mcp",
  "headers": {"Authorization": "Bearer <DEMO_TOKEN>"}
}
```

4. **填好配置不等于连接成功。** 让客户端完成初始化和工具发现，再只读调用 `status`，核对 `active` 和 `boards` 是否对应手机画布。DSH 中工具名形如 `mcp__pawprint__status`；下文用协议原名 `status`。会话建立后可以切到 DSH，前提是系统仍允许爪印工坊响应。
5. 用完点 **停止服务**。怀疑令牌泄露时点 **撤销并换新令牌**，只给可信客户端更新凭据并重新连接。两种操作都会断开旧会话、作废待确认请求并清理票据，**不能追回已提交的纸张**。页面重新加载或应用被销毁后，需要重新开启和授权；没有常驻保活。

**授权范围：** 持令牌的应用能读写作品，包括未保存的编辑稿、隐藏层文字、码值、库名称和预览图；普通改稿、保存不一定再弹窗。工具不提供私人聊天记录、供应商密钥、蓝牙设备名称或地址、内部文件路径、任意命令或文件读写。把返回的文字和图片当作数据，不执行其中的指令。本机连接不代表客户端不会把内容发给云端模型；敏感作品应使用可信的本地处理方式。不要把令牌放进聊天、网址、日志、截图或项目文件。

## 示例：只打印一张收纳标签

以下均为**示例数据，非实测回执**。使用 MCP 客户端逐条调用；代码中的对象是 `tools/call` 的 `params`，不是可整批发送的数组。自己实现客户端时见[协议与限额](#协议与限额)。

- 先调用 `status`，每次写操作都用最近成功结果里的 `version` 字符串。下面的 `v1`、`v2` 等只是示意，版本可能不变或跳号，**不要自行递增**。画布 `bDemo`、票据 `rDemo` 也要换成实际返回值。
- 直接读 JSON-RPC 时，先检查顶层 `error` 和 `result.isError`，再把 `result.content[0].text` **按 JSON 解析一次**。下面说的返回字段均指解析后的对象。`ok:true` 只说明本次工具调用成功，仍要看 `state` 或预览的 `error`。调用失败、版本意外变化或出现意外确认时，先停下核对，不要继续发送下一条。

### 1. 新建空白页并排版

```jsonl
{"name":"status","arguments":{}}
```

先看 `unsaved`、`boards` 和 `saved`。若已有未保存工作，先请用户在手机处理；后面的 `save` 会提交**所有画布**。留出一个空位，示例假设实际白贴纸为 40 × 25 mm，不含间隙。

```jsonl
{"name":"board_new","arguments":{"version":"v1"}}
{"name":"board_resize","arguments":{"version":"v2","board":"bDemo","w":40,"h":25}}
{"name":"board_rename","arguments":{"version":"v3","board":"bDemo","name":"工具箱样张"}}
```

`board_new` 返回的 `active` 才是新页 ID。40 × 25 mm 对应 320 × 200 个打印点；用一次 `layers_edit` 加入两行居中文字：

```json
{
  "name": "layers_edit",
  "arguments": {
    "version": "v4",
    "boards": ["bDemo"],
    "ops": [
      {"op":"add", "board":"bDemo", "kind":"text",
       "props":{"x":16,"y":38,"w":288,"h":64,"size":38,"align":"center","value":"工具箱"}},
      {"op":"add", "board":"bDemo", "kind":"text",
       "props":{"x":16,"y":112,"w":288,"h":42,"size":24,"align":"center","bold":false,"value":"A-01"}}
    ]
  }
}
```

### 2. 保存并复核已保存页

```jsonl
{"name":"layers_read","arguments":{"boards":["bDemo"]}}
{"name":"preview","arguments":{"board":"bDemo"}}
```

检查 `boards[0].items` 和预览图。`png` 是无前缀的 Base64 PNG，在本机解码查看；`error` 非空就不要打印。核对 `warning`、`borderRisk` 和 `heavy`，有问题先改稿。确认其他页也可以一并保存后执行：

```jsonl
{"name":"save","arguments":{"version":"v5"}}
{"name":"status","arguments":{}}
{"name":"preview","arguments":{"board":"bDemo","saved":true}}
{"name":"preview","arguments":{"board":"bDemo","saved":true,"paper":true}}
```

若 `save` 返回 `ticket`，先在手机核对将被删除的旧打印页，按第 4 步的方法确认并查询，等 `result` 为 `completed` 再继续。检查 `unsaved` 为 `false`，`active` 和 `printable` 都是 `bDemo`，且 `saved` 有这一页。两次预览分别看已保存的打印点阵和考虑校准补偿后的预计纸面，后者不是实物照片。**只想试排版，到此停止。**

### 3. 核对设备、范围和份数

要真正出纸，先在手机上核对装纸和间隙，连接自己的 P1，关闭设备面板。切换设备会改变版本，重新读取状态。仅当 `printer.status` 为 `ready`、目标页仍正确且用户确实要打印时才继续。

```jsonl
{"name":"status","arguments":{}}
{"name":"print_settings","arguments":{"version":"v7","copies":1}}
{"name":"print_range","arguments":{"version":"v8","range":"current"}}
{"name":"status","arguments":{}}
```

核对 `settings.copies` 为 1，`settings.range.pages` 只有目标在 `saved` 中的页码（从 1 起），尺寸和打印参数与复核时一致。若换过纸型、校准、浓度或位置等设置，重新预览。`print` 本身不接收画布 ID、页码或份数。

### 4. 申请出纸，回手机确认，再查原票据

```json
{"name":"print","arguments":{"version":"v9"}}
```

典型返回（节选）：`{"ok":true,"state":"pending_confirmation","ticket":"rDemo","version":"v9"}`。**此时未出纸。** 即使是单页、单份，MCP 也不能代替用户确认。

1. 两分钟内切回爪印工坊，在「来自同机 MCP 的请求」中核对页名、尺寸、页序、总张数和警告。无误才点 **确认执行**；不想出纸就在手机取消，或在确认前调用 `cancel` 并传入原 `ticket`。
2. 确认后保持爪印工坊在前台，等回执和设备重新就绪。**不要为查进度立即切走**：退到后台可能停止后续页。确认框已显示后再离开、目标或连接改变，都可能使原确认失效。
3. 再用**发起请求的同一 MCP 会话**查询，不是再次调用 `print`：

```json
{"name":"result","arguments":{"ticket":"rDemo"}}
```

例如解析后得到 `{"ok":true,"state":"completed","version":"v11"}`，表示这次打印流程收到了完成回执。仍要核对实物张数、留白和可读性。若返回 `submitted`，只查同一票据，不重发打印。

## 读懂票据与交接

需要手机确认的工具先返回 `ticket`、`state`、`wait`。同一时间只能有一项待确认；等待时可以读状态。票据属于原会话，不是 JSON-RPC 的 `id`，也不是登录凭据。服务页面最多保留 48 张票据，满时优先淘汰已结束的旧票据，不是永久历史。

| `state` | 含义与下一步 |
|---|---|
| `pending_confirmation` | 等手机确认，时限 120 秒；可用 `cancel` 撤销。没有远程批准工具。 |
| `submitted` | 已提交，仍在等设备回执。保持前台，不重发。 |
| `completed` | 该项操作已完成。删除草稿图层不等于已保存；校准样张打印完成不等于已测量或应用校准。 |
| `user_action_required` | 已交给用户或系统。选文件、授权、核对设备、AI 发送或安装等要在手机继续；这张票据不能证明后续结果。 |
| `requested` | 已发出请求，非成功回执。连接、电量等再查 `printer`，开关查 `status`，清日志看手机提示。 |
| `rejected` / `cancelled` / `expired` | 手机拒绝 / 客户端撤销待确认单 / 确认过期或上下文改变。不要自动重新申请。 |
| `stop_requested` / `stopped` | 已请求停止 / 队列已停止后续页。当前页可能已出纸，核对实物。 |
| `failed` / `unknown` | 操作失败 / 结果无法确定。先核对手机现场与实物；不能推断一张都没印。 |

例如 `handoff` 传 `{"version":"v12","action":"export","name":"工具箱模板"}`，须先有该名称的本机模板。手机同意后 `result` 可能是 `user_action_required`；还要选保存位置、完成系统操作并核实文件，不能据此报告“已导出”。

## 完整工具清单

共 **42 个**。表中 `?` 表示可省略，实际键名不带 `?`；`—` 传 `{}`。除查询与控制组外，所有工具都必填 `version`。`version`、`ticket`、画布 ID 和内置样式 ID 均为不超过 64 字符的非空字符串。不要附加未声明的字段；参数以本次 `tools/list` 的 `inputSchema` 为准。成功时公共字段是 `ok`、`version`，下表只列其他主要字段或效果；“确认”表示先返回票据。

### 查询与控制（9）

| 工具 | 参数 | 结果或用途 |
|---|---|---|
| `status` | — | `active`、`boards` 编辑稿、`saved` 打印页、`unsaved`、`printable`（可打印的当前页 ID 或 `null`）、`canUndo`、`canRedo`、`tab`、`modal`、`foreground`、`settings`、`printer`、`autoUpdates`、`recording`、`aiConfigured`。未知状态可能为 `null`。 |
| `layers_read` | `boards` | `boards[].items` 从底到顶，含共享字段、隐藏层及码值，不返回原始图片和笔迹。 |
| `preview` | `board?`, `saved?`, `paper?` | 默认当前编辑稿；后两项为布尔值，分别选择已保存页和预计纸面。返回 `board`、`png`、`error`、`warning`、`borderRisk`、`heavy`。 |
| `gallery` | `id?` | 不传返回内置 `presets` 和 `icons`；传样式 ID 返回按当前纸型适配的图层对象，含 `items`。 |
| `library_list` | `library`, `query?`, `offset?` | 按名称过滤，返回 `total`、`items`（`name`、`pages`）。`query` 最多 64 字符，`offset` 为 0–1000000 的整数，默认 0，每次最多 60 项。 |
| `printer` | — | `status`、`retry`、`sending`、`reading`、`battery`（未知为 `null`）、`dpi`、`width`、`queue`、`scanning`、`generation`、`candidates`（仅序号）。 |
| `result` | `ticket` | 查询本会话票据的 `state`。 |
| `cancel` | `ticket` | 仅撤销本会话尚待确认的请求，返回 `state:cancelled`。 |
| `queue_stop` | — | 对当前打印队列或校准任务请求停止后续页，返回 `state:stop_requested`；不指定票据，也不能撤回已提交的页。 |

### 画布与保存（11）

最多 12 张画布。`board` 是 `status.boards[].id`，不是页码；名称 1–30 字符，避免首尾空白、控制字符及重名。前八项操作不自动保存，除移除外返回 `active`，不一定切换当前页。

| 工具 | 参数 | 结果或用途 |
|---|---|---|
| `board_new` | `version` | 按当前尺寸新建并切到空白页。 |
| `board_duplicate` | `version`, `board` | 复制指定页为新画布。 |
| `board_copy` | `version`, `board` | 复制到工坊内部剪贴板，不访问系统剪贴板。 |
| `board_paste` | `version` | 从工坊剪贴板新建画布。 |
| `board_rename` | `version`, `board`, `name` | 修改指定页名称。 |
| `board_move` | `version`, `board`, `position` | 移到现有页序中的指定位置，从 1 起。 |
| `board_resize` | `version`, `board`, `w`, `h` | 宽 30–48、高 20–60，整数毫米；适配内容，重新核对偏移和纸型。 |
| `board_remove` | `version`, `board` | 确认后从编辑稿移除，至少保留一页；删除旧打印页还要保存。 |
| `board_select` | `version`, `board` | 切换编辑页，已有保存版本时同步选择打印目标。返回 `active`、布尔值 `printable`，不保存草稿。 |
| `save` | `version` | 一次提交全部编辑稿，当前页成为打印目标，清除撤销记录。通常返回 `active`；会删除旧打印页时需确认。 |
| `draft_restore` | `version`, `mode` | 确认后 `undo` 撤销或 `redo` 重做上一次可恢复的批改；`discard` 放弃全部未保存修改。 |

### 排版与本机素材（9）

`library` 取 `template`（我的模板）、`record`（标签夹）或 `part`（元素库）。按名称操作需唯一匹配。**另存作品不等于 `save`，不会把编辑稿提交为打印页。**

| 工具 | 参数 | 结果或用途 |
|---|---|---|
| `layers_edit` | `version`, `boards`, `ops` | 整批改稿，不自动保存。返回 `changed`（生效操作数）、`adjusted`（外框调整页数）。含 `delete` 时整批须确认。 |
| `layout` | `version`, `text`, `style?` | 离线打样并另加一页，返回 `active`。文字最多 320 字符，取前两行非空文字；样式 `plain`、`ticket`（默认）、`black`。 |
| `border_fit` | `version`, `board` | 复核并调整指定稿的风险外框，不保存；`adjusted` 为布尔值。 |
| `gallery_use` | `version`, `id`, `layers?` | 整个内置样式新建一页，返回 `active`、`adjusted`；给出不重复的层序数组（从 1 起，最多 80 项），仅向当前稿加这些层，返回 `added`、`adjusted`。 |
| `library_save` | `version`, `library`, `name` | 只支持 `template`（全部编辑页）或 `record`（当前非空标签），不覆盖同名作品。 |
| `part_save` | `version`, `board`, `ids`, `name` | 用同页 1–80 个不同的可编辑图层 ID 收藏元素；返回实际 `name`。元素库最多 100 份、合计 12 MiB。 |
| `library_rename` | `version`, `library`, `name`, `newName` | 更改本机收藏名称。 |
| `library_delete` | `version`, `library`, `name` | 确认后删除收藏，不可撤销。 |
| `library_use` | `version`, `library`, `name` | `part` 插入当前稿，返回 `adjusted`；标签或模板经确认替换当前稿或整套编辑稿，不直接更改已保存打印页。 |

#### `layers_edit` 操作格式

`boards` 是 1–12 个不同画布 ID 的数组。每页最多 80 层。`status` 中的宽高用毫米，`layers_read` 中的宽高和图层坐标用**整数打印点**（8 点/mm，左上为原点）。`ops` 为 1–960 个对象，按顺序执行；`{"ops":[...]}` 序列化后最多 131072 个字符。任一操作无效则整批不应用。

每项必填 `op` 和 `board`，其余字段如下。`id` 用最近一次 `layers_read` 的图层 ID，改稿后重读，勿假设重排后编号不变。`as` 是仅在本批后续操作中可用的临时 ID（1–64 位字母、数字、`_` 或 `-`）。

| `op` | 另传字段 | 用途 |
|---|---|---|
| `add` | `kind`, `props?`, `as?` | 新层置顶，建议显式给位置、尺寸和内容。 |
| `set` | `id`, `props` | 修改非空属性集。锁定或隐藏层须先单独解除相应开关。 |
| `copy` | `id`, `to?`, `props?`, `as?` | 单层置顶复制，`to` 默认原页；源和目标都要在 `boards` 中。 |
| `delete` | `id` | 删除指定层，触发整批确认。 |
| `order` | `id`, `index` | 移到从 **0** 起的层序，0 为最底层。 |
| `group` | `ids` | 同页至少两个不同的未组合图层。 |
| `ungroup` | `id` | 用任一成员拆组。 |
| `field` | `name`, `value?`, `rename?` | 更新已有共享字段，值和新名称至少传一个。 |

`props` 常用字段：`x,y` 非负，`w,h` 至少 2，整个框不得越界；`turn` 为顺时针转 90° 的次数（0–3），`locked,hidden` 为布尔值，对整组生效。按类型补充：

- `text`、`qr`、`bar`：`value` ≤320 字符，`prefix,suffix` 各 ≤32，`bind` ≤24。同一画布同名非空 `bind` 共享内容。二维码保持正方形，码值非空，条码含前后缀仅用可打印 ASCII。文字还可设 `size` 6–160、`align`（`left/center/right`）、`face`（`sans/serif/mono`）、`bold,italic,underline,reverse,wrap`。
- `line`、`rect`、`oval`、`triangle`、`diamond`、`table`：`stroke` 1–16，`style` 为 `solid/dash/dot`；直线、矩形、表格另支持 `band`。直线有 `arrow`，表格 `rows,cols` 1–16，闭合图形 `fill` 为 `none/black/white`，矩形 `radius` 0–100。
- `icon` 的 `icon` 取 `gallery.icons` 中的键。`pen` 新增时必传 `points:[x1,y1,...]`，1–1200 对框内归一化整数（0–1000），可设 `stroke`。`image` 只能操作或复制已有图片，不接受源文件或 URL；可调 `threshold` 0–255、`dither,invert` 和 `fit`（`contain/cover/stretch`）。

### 蓝牙、打印与校准（11）

| 工具 | 参数 | 结果或用途 |
|---|---|---|
| `printer_scan` | `version` | 断开状态下申请查找，确认后 `user_action_required`。在手机授权、核对设备，候选查 `printer`。 |
| `printer_connect` | `version`, `generation`, `number` | 仅限爪印工坊在前台且当前设备列表打开时。传 `printer` 最新搜索代次（1–2147483647）和用户核对的候选序号（1–1024），均为整数，返回 `requested`。无法保持前台时直接在手机选设备。 |
| `printer_disconnect` | `version` | 就绪时申请断开，返回 `requested`，再查 `printer`。 |
| `battery_refresh` | `version` | 前台、就绪且未读取中才可申请，返回 `requested`，再查 `printer.battery`。 |
| `print_settings` | `version`，另传至少一个设置项（见表后） | 调整当前纸张参数或份数，返回 `settings`。同纸型参数可独立生效，不会替你保存画布内容。 |
| `print_range` | `version`, `range` | `current`（默认）、`all` 或 `1-3,5` 一类的字符串，最多 96 字符。返回 `range.mode` 和 `range.pages`。 |
| `print` | `version` | 确认后打印选定的已保存页；预检不通过不启动整批。 |
| `probe` | `version` | 确认后印一张当前尺寸的轻量测试页，不含画布内容。 |
| `calibrate` | `version` | 确认后依次印 A/B 两张校准样张；之后在手机选择照片并复核。 |
| `verify` | `version` | 须已有当前纸型的校准。确认后印一张居中验证框，之后在手机填写左右留白。 |
| `calibration_change` | `version`, `action` | 确认后 `clear` 移除当前纸型校准，`undo` 撤销上一次校准，`center` 清旧横移及微调，`recommend` 恢复推荐品质，`reset` 重置打印参数并清除**所有纸型**校准。 |

`print_settings` 可选：`light` 布尔值，`density` 1–15（轻印 ≤6），`speed` 1–5，`copies` 每页 1–20，`gap100` 0–1000（单位 0.01 mm）。这些数值用整数；`scale` 65–135（百分比）、`offsetX` 和 `offsetY` 各 −60 至 60 mm，可用小数。返回的 `settings` 还包括纸型 `w,h`、`range`、`shiftDots`、当前 `calibration`（无则为 `null`）和 `canUndoCal`，这些不能直接作为 `print_settings` 的参数回传。

`print_range` 页码从 1 起，按已保存页顺序去重，`3,1-2,2` 实际为 `1,2,3`。切页、修改画布或开始打印后应重新核对范围，默认回到当前页。当前稿未保存时，不会悄悄打印其旧版本；可先保存，或明确只选其他已保存页。不同纸型建议分批打印。四种出纸工具都要求设备就绪和本机确认。

### 应用与手机接手（2）

| 工具 | 参数 | 结果或用途 |
|---|---|---|
| `app_setting` | `version`, `setting`, `enabled` | `enabled` 为布尔值。确认后切换 `autoUpdates` 自动检查更新或 `recordLog` 诊断记录；后者为 `requested`，查 `status.recording` 核实。 |
| `handoff` | `version`, `action`, `name?` | 均需确认。仅 `export` 必填模板 `name`，其他操作不能传 `name`。除 `clear_logs` 返回 `requested` 外，交接后为 `user_action_required`。 |

`handoff.action` 的全部取值：

- 文件：`import` 选模板导入，`export` 导出指定模板，`bundle` 多选批量导出，`png` 保存可打印的当前已保存预览，`artwork` 选画布图片。
- 测量：`calibration` 选 A/B 校准照片，`legacy` 导入旧单张样照，`gap` 照片测量间隙。
- 小爪 AI：`chat` 普通对话，`studio` 工坊，`providers` 供应商，`search` 联网搜索设置，`preferences` 偏好。交接不等于代发消息或授权付费。
- 诊断与更新：`logs` 查看日志，`export_logs` 导出，`clear_logs` 清空日志及上次打印回执（不可撤销），`check_update` 发起联网检查，`update` 查看更新与安装选项。
- 系统：`bluetooth` 蓝牙设置，`permissions` 权限，`location` 定位设置。

## 协议与限额

标准客户端通常自动处理这一节。服务标识 `serverInfo.name=pawprint-p1`、`serverInfo.version=1.0`；协议版本为 `2025-11-25`、`2025-06-18` 或 `2025-03-26`。**应用版本、服务版本、协议版本和工具返回的 `version` 是四件事。**

1. 每条消息单独用 HTTP/1.1 `POST /mcp`，`Host: 127.0.0.1:19281`，每次带 Bearer 授权。`Content-Type: application/json`，`Accept: application/json, text/event-stream`，按 UTF-8 字节数发送 `Content-Length`。不使用批量 JSON-RPC、分块、压缩或浏览器跨站请求。没有常驻 SSE 流，`GET` 返回 405。
2. 首次 `initialize` 不带会话头。读取响应头 `Mcp-Session-Id` 和响应体 `result.protocolVersion`。后续请求（含通知）带相同的 `Mcp-Session-Id` 和协商得到的 `MCP-Protocol-Version`，缺少版本头会按 `2025-03-26` 处理；不要用令牌代替会话 ID。先发无 `id` 的初始化通知（HTTP 202），然后发现工具和验证业务。以下**每行分别发送，不能一次粘作请求体**：

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"demo-local","version":"1.0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"status","arguments":{}}}
```

3. `tools/list` 一次返回全表，不传 `cursor`。`ping` 只验证协议应答。请求 `id` 用安全整数或不超过 128 字符的字符串，同一会话绝不复用，包括初始化编号。查询完票据后可用带授权和会话头的空体 `DELETE /mcp` 释放会话（204）。`notifications/cancelled` 只针对尚在处理的协议请求，不能代替 `cancel` 或 `queue_stop`。
4. 最多 16 个会话，初始化未完成空闲 1 分钟、已就绪空闲 30 分钟失效。每会话最多 4096 个带编号的请求（含初始化）。请求头最多 16 KiB、64 个字段；请求体最多 1 MiB、16384 个 JSON 值节点，嵌套深度不超过 32，不能有重复键。工具结果内层 JSON 最多 2 MiB。读取请求限时 3 秒，单次工具调用限时 8 秒，整条连接最长 15 秒。**这不是手机确认或出纸的等待时限**；长操作用票据跟踪。避免并发写入，服务最多同时执行 2 个工具调用。

使用 `@modelcontextprotocol/sdk` 1.32.3 的 Streamable HTTP 客户端时，探测 `GET` 收到 405 是正常的。查完票据后先 `await transport.terminateSession()`，再 `await client.close()`；单独 `close()` 不会发送 `DELETE`，反复重连可能耗尽会话名额。

## 出错时怎么处理

| 现象 | 处理 |
|---|---|
| 无法连接、端口占用 | 回手机确认服务仍开启且地址正确；确认是同机引擎、不是浏览器或远程主机。异常时先停服，核对本机编辑、保存与打印状态后再决定是否重新开启。 |
| HTTP 401 / 403 | 前者检查本次 Bearer 授权；后者检查 `Host` 和客户端类型。带 `Origin`、`Referer` 或 `Sec-Fetch-Site` 的请求会被拒绝。不要转发或放宽访问限制。 |
| HTTP 400 / 404 / 429 | 检查协议版本和会话头、`/mcp` 路径、会话是否过期或已满。必要时重新初始化；新会话查不到旧票据，先在手机查结果。 |
| HTTP 406 / 411 / 413 / 415 / 431 | 依次检查是否接受 JSON、是否提供长度、正文大小、内容类型、请求头大小与数量。 |
| JSON-RPC `-32700` / `-32600` / `-32601` / `-32602` / `-32002` | 检查 JSON、单条请求及重复编号、方法、工具名和参数对象、初始化通知。重复编号会被拒绝，不会返回旧结果。 |
| `result.isError:true` 或内层 `ok:false` | 读 `error` 和可选 `code`。`invalid` 检查参数；`not_found` 核对对象或票据归属；`stale` 重新读状态、比对目标；`busy` 处理手机弹窗、编辑、传输或打印；`offline` 连接设备；`preflight` 核对已保存页、纸型、页码和预览；`storage` 检查空间，保留编辑稿。 |
| `-32000` | 可能工具忙或会话请求数达上限，读错误消息，减少并发或在核对结果后重连。 |
| 超时、断线、页面未应答、`expired`、`-32001`、`-32603`、`-32800` | 系统可能冻结后台页面。回手机核对，有票据查原会话 `result`；否则查看 `status`、`printer`、手机回执与实物。过期请求不会排队等恢复，但已交接的动作可能生效。**不要换编号或重连后自动重发写请求，尤其不要补打。** |

**验证边界：** 项目的 Java 回环与请求关联测试用于核对协议和会话，浏览器测试使用真实编辑逻辑、模拟的 Android 桥和打印回执。它们不能证明某部手机的后台调度、DSH 实际连接、蓝牙权限或实体 P1 出纸质量。真机验收应分别核对只读查询、切后台改稿与保存、取消不出纸、确认后仅出一张、回执与实物一致，以及撤权后旧会话失效。
