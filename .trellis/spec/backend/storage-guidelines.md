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

- `configBuild` 是已提交的 versionCode；`studio` 是待移除的旧版整包。另有 `recording`、`lastTrace`、`aiUpgradePending`。不要在 SharedPreferences 新增画布、会话、模板或密钥正文。
- `PawUpgrade.start` 先写 `before<key>` 备份及 `upgrading` 清单，转换辅助数据、发布并回读 `root`。旧版本未完成时才可按清单恢复，包括有条件地移除本次新建的根。已提交版本遇到残留清单只能清理，不能回滚新数据。空白首次安装建根后提交，不需要已有配置的迁移步骤。
- 第 82 步调用 `upgradeAi(): String`。仅 `ready` 和 `deferred` 允许进入第 95 步 `finishUpgrade(): boolean`。后者一次提交 `configBuild`、移除 `studio` 并同步 `aiUpgradePending`；失败时连同内存缓存恢复旧值。**不要用 `if (upgradeAi())`**，字符串 `invalid` 也是真值。

| `AiVaultUpgrade.run` 的结果 | 桥返回值 | 行为 |
|---|---|---|
| 无密文、已验证当前格式、旧格式转换写入并回读成功 | `ready` | 不额外改写有效新格式；清除待恢复标记 |
| 仅 `reader.decrypt()` 抛 `GeneralSecurityException` 或 `ProviderException` | `deferred` | 不写密文、不创建替代密钥；提交标记，离线工作区可用 |
| 文件 I/O、明文格式、写入或回读校验失败 | `invalid` | 停止启动，按清单恢复工作区，提示重试和导出诊断 |

- 待恢复时 `AiStore.load` 不触发迁移，也不能当空配置覆盖。用户显式进入供应商管理才通过 `openSettings` 重试，回读成功后再清标记；清除不可读配置必须在原生窗口二次确认。明文字节在 `finally` 中清零。密钥不可用不等于已永久丢失，也不承诺恢复。
- 回归 `AiProfilesTest` 覆盖读取异常、损坏、清零和写失败；`tests/connected.cjs` 模拟旧版本、提交失败、两侧中断、重启和显式重试。不可将模拟替身等同于 AndroidKeyStore 真机验证。
- 新增迁移必须可重复执行、可验证、失败可回退；先写测试（参考 `tests/workspace.cjs`、`tests/studio.cjs` 的迁移场景与 `ShelfFilesTest.java`）。绝不清空应用数据。
- 数据限制以代码为准并保持在 JS：最多 12 张画布、每张最多 `PawDesign.limit` 层、24 组会话×每组 60 条、元素库 100 份/12 MiB 等。原生不复制这些业务上限，只保留安全上限（20 MiB/条）。

## AI 密文与敏感数据

- `AiStore` 使用 AndroidKeyStore 里的 AES-256-GCM 密钥，文件 `getNoBackupFilesDir()/ai-relay-v1.bin`（不进备份），`AtomicFile` 写入；格式为 12 字节 IV + 密文 + GCM tag。只允许 `AiProfiles.MAX_BYTES` 内的配置。
- 密钥和密文不进 WebView、导出文件或日志；页面只接收展示用连接元数据和明确选择的附件预览。附件不落入历史、工作区或 MCP；对话正文可能含用户或模型引用的内容。测试只使用虚构配置。
- 照片、导出图片只经 SAF/临时文件流转，不写公共存储；旧文件清理不得误删用户选择的结果。

## 测试要求

- 改 `ShelfFiles`、`AiStore`、`TemplateFile`、`UpdateFiles`、迁移或写入顺序：补纯 Java 测试（临时目录）并跑 `scripts/test.sh`。至少覆盖截断 UTF-8、大小上限、半写/失败回滚、重名/坏 key、断电后根记录完整性。
- 改 JS 存储/schema：补 Node 测试覆盖旧格式升级、索引分片边界、读取失败不覆盖、写失败回滚、清理顺序。
