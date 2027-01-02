# 实施清单 U

- [x] 对照[接入调研](../01-02-pawprint-mcp-upgrade/research/mcp.md)核对页面、原生、AI 校验与打包引用。`tests/connected.cjs` 覆盖普通功能和命令回复不得执行的负例。
- [x] 移除 `ubuntu.js`、专用样式、终端、Manifest 声明、原生类和测试编译依赖；不触碰外部应用或文件。
- [x] `tests/connected.cjs`、`tests/assistant.cjs` 随全量回归通过，设置和返回键使用模拟桥验收。正式包通过 `tests/package.py` 检查，无命令权限、接收器、专用脚本或命令类。

旧数据迁移已用样本回归，真机覆盖安装的核对项见[总任务](../01-02-pawprint-mcp-upgrade/implement.md#待现场确认)。
