# 存储与迁移（无数据库）

本项目没有 SQLite/Room/ORM。持久化由两层组成：原生 `ShelfFiles` 保存不可变记录，前端 `shelf.js` 负责 schema、索引和提交顺序。另有两个例外：SharedPreferences 保存少量迁移/日志标志，`AiStore` 保存加密的 AI 配置。

## `ShelfFiles`（`getFilesDir()/shelf/`）

- key 只允许 `^[a-z][a-z0-9]{0,60}$`（`main` 传 `'root'`、`'upgrading'`、`'aiprefs'`、`'aichats'` 等）。
- 单条 JSON 上限 20 MiB（UTF-8 字节数）。超限 `put` 返回 `false`；读取时超限视为失败。
- 写入是临时的同目录文件 + 完整写出 + fsync + 原子改名 + 目录同步；防止半写和目录项丢失。读严格 UTF-8，拒绝坏编码。
- 语义：`get(key)` 返回 `""` 表示不存在，返回 `null` 表示读取/解析失败；`put` 返回 `true/false`；`remove` 返回是否删掉。前端必须区分“空”和“失败”，绝不能把读取失败当成空库。
- 目前全部单线程调用；改并发前先确认没有跨进程写者，不要绕开临时文件+改名。

## 前端持久化约定（改 schema/读写规则时读 `app/src/main/assets/shelf.js`）

- 根记录 `root`：`shelf:2`、`build`（写入时的 versionCode）、`indices`、当前画布状态和设置等。
- 保存的设计（`t…`）和画布（`d…`）记录不可变；索引分片 `i…` 每片最多 48 个引用，引用带 `id/name/w/h/count/search` 等。记录内容用 `PawPortable.pack` 生成，图片按 `artwork` 索引压缩。
- 提交顺序：先写新记录 → 再写新索引分片 → 最后 `shelfPut('root', …)`。根写成功后才清理旧索引/旧记录；根写入前失败要回滚删除本次新建但未发布的记录。不得原地改已发布记录。
- 读取时先校验整个根、再读取索引（每片 48 个）和被引用记录；任何解析失败设置 `blocked`，此后禁止 `save`，不能以默认数据覆盖。
- `PawShelf.save` 的 `verify` 模式用于迁移/高风险写入：写完回读并逐字比较。根写入成功后的清理失败可以下次再清，但发布前失败必须回滚。
- 浏览器（测试）走 `localStorage`，没有 `shelf*` 方法时用 `PawUnpack` 的整包格式；两条路径的数据形状要一致。

## SharedPreferences 与迁移

- `configBuild`（上次升级到的 versionCode）、`studio`（旧版整包数据，迁移后移除）、`recording`、`lastTrace` 只存小标量（当前代码仅这四个 key），使用仓库既有 key。不要把画布/会话/模板写进 SharedPreferences。
- 升级：`PawUpgrade.start`（`upgrade.js`，历史本地格式的唯一导入点）先把旧数据备份为 `upgrading`，转换并验证新 `root`，再通过 `AppBridge.finishUpgrade()` 提交；后者把 `configBuild` 改成新 versionCode 并删除旧 `studio`，若写盘失败要恢复旧值。`read()` 在 `previousBuild() < buildNumber()` 时只返回旧 `studio`，否则返回 `{}`，因此提交是切换新数据的开关。
- AI 配置还单独走 `AiStore.migrate`（`upgradeAi`），失败时必须回固定错误，不能删除源数据。迁移中断期间允许保留 `upgrading`；`shelfRemove('root')` 在存在 `upgrading` 且旧版本未完成时才有特殊放行，不要放宽。
- 新增迁移必须可重复执行、可验证、失败可回退；先写测试（参考 `tests/workspace.cjs`、`tests/studio.cjs` 的迁移场景与 `ShelfFilesTest.java`）。绝不清空应用数据。
- 数据限制以代码为准并保持在 JS：最多 12 张画布、每张最多 `PawDesign.limit` 层、24 组会话×每组 60 条、元素库 100 份/12 MiB 等。原生不复制这些业务上限，只保留安全上限（20 MiB/条）。

## AI 密文与敏感数据

- `AiStore` 使用 AndroidKeyStore 里的 AES-256-GCM 密钥，文件 `getNoBackupFilesDir()/ai-relay-v1.bin`（不进备份），`AtomicFile` 写入；格式为 12 字节 IV + 密文 + GCM tag。只允许 `AiProfiles.MAX_BYTES` 内的配置。
- 密钥、配置、会话、聊天文件永不进入 WebView、SharedPreferences 明文、导出文件或日志。测试替身只验证加解密格式，不截图/不打印真实配置。
- 照片、导出图片只经 SAF/临时文件流转，不写公共存储；旧文件清理不得误删用户选择的结果。

## 测试要求

- 改 `ShelfFiles`、`AiStore`、`TemplateFile`、`UpdateFiles`、迁移或写入顺序：补纯 Java 测试（临时目录）并跑 `scripts/test.sh`。至少覆盖截断 UTF-8、大小上限、半写/失败回滚、重名/坏 key、断电后根记录完整性。
- 改 JS 存储/schema：补 Node 测试覆盖旧格式升级、索引分片边界、读取失败不覆盖、写失败回滚、清理顺序。
