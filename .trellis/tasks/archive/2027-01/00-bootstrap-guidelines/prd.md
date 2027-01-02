# Bootstrap Task: Fill Project Development Guidelines

**You (the AI) are running this task. The developer does not read this file.**

The developer just ran `trellis init` on this project for the first time.
`.trellis/` now exists with empty spec scaffolding, and this bootstrap task
exists under `.trellis/tasks/`. When they want to work on it, they should start
this task from a session that provides Trellis session identity.

**Your job**: help them populate `.trellis/spec/` with the team's real
coding conventions. Every future AI session — this project's
`trellis-implement` and `trellis-check` sub-agents — auto-loads spec files
listed in per-task jsonl manifests. Empty spec = sub-agents write generic
code. Real spec = sub-agents match the team's actual patterns.

Don't dump instructions. Open with a short greeting, figure out if the repo
has any existing convention docs (CLAUDE.md, .cursorrules, etc.), and drive
the rest conversationally.

---

## Status (update the checkboxes as you complete each item)

- [x] Fill backend guidelines
- [x] Fill frontend guidelines
- [x] Add code examples

---

## Spec files to populate


### Backend guidelines（已按实际结构填写）

| File | What to document |
|------|------------------|
| `.trellis/spec/backend/index.md` | 范围、开始前检查、质量门槛 |
| `.trellis/spec/backend/directory-structure.md` | 类与资源布局、纯 Java 规则与 Android 适配的边界 |
| `.trellis/spec/backend/webview-bridge.md` | `PawAndroid` 桥、事件、请求/页面代次、线程模型 |
| `.trellis/spec/backend/storage-guidelines.md` | 无数据库的文件持久化（替代原数据库模板） |
| `.trellis/spec/backend/error-handling.md` | 失败返回、回滚、未知结果 |
| `.trellis/spec/backend/logging-guidelines.md` | MaintenanceLog 白名单、格式与隐私红线 |
| `.trellis/spec/backend/networking-security.md` | 出网白名单、WebView/Manifest 安全、更新校验 |
| `.trellis/spec/backend/ai-guidelines.md` | AI 配置密文、原生编辑、中转协议与取消 |
| `.trellis/spec/backend/print-guidelines.md` | 标签规格、PNG 校验、任务身份、回执 |
| `.trellis/spec/backend/ubuntu-workspace.md` | Termux 桥与文件操作约束 |
| `.trellis/spec/backend/quality-guidelines.md` | 构建、测试、打包检查、版本号同步 |


### Frontend guidelines（已按实际结构填写）

| File | What to document |
|------|------------------|
| `.trellis/spec/frontend/index.md` | 范围、开始前检查、质量门槛 |
| `.trellis/spec/frontend/directory-structure.md` | 资源布局、脚本加载顺序、样式拆分 |
| `.trellis/spec/frontend/javascript-conventions.md` | 经典脚本/IIFE/全局对象、依赖注入、异步 |
| `.trellis/spec/frontend/ui-guidelines.md` | 页面、弹层、按钮、图标、无障碍、响应式（替代原组件/Hook 模板） |
| `.trellis/spec/frontend/state-management.md` | 草稿与已保存、存储提交、请求/代次 |
| `.trellis/spec/frontend/type-safety.md` | 无 TypeScript 时的运行时校验与导入/AI 边界 |
| `.trellis/spec/frontend/canvas-and-print.md` | 设计模型、单位、编辑、渲染、队列、校准 |
| `.trellis/spec/frontend/ai-assistant.md` | 聊天、上下文压缩、Studio 操作与自主模式 |
| `.trellis/spec/frontend/quality-guidelines.md` | Node/Playwright 测试、离线/CSP、打包资产 |

原模板中的 `database-guidelines.md`、`component-guidelines.md`、`hook-guidelines.md`
不适用于本项目（无数据库、无组件框架/Hook），已删除；对应内容分别落到
`storage-guidelines.md`、`ui-guidelines.md`。


### Thinking guides (already populated)

`.trellis/spec/guides/` contains general thinking guides pre-filled with
best practices. Customize only if something clearly doesn't fit this project.

---

## How to fill the spec

### Step 1: Import from existing convention files first (preferred)

Search the repo for existing convention docs. If any exist, read them and
extract the relevant rules into the matching `.trellis/spec/` files —
usually much faster than documenting from scratch.

| File / Directory | Tool |
|------|------|
| `CLAUDE.md` / `CLAUDE.local.md` | Claude Code |
| `AGENTS.md` | Codex / Claude Code / agent-compatible tools |
| `.cursorrules` | Cursor |
| `.cursor/rules/*.mdc` | Cursor (rules directory) |
| `.windsurfrules` | Windsurf |
| `.clinerules` | Cline |
| `.roomodes` | Roo Code |
| `.github/copilot-instructions.md` | GitHub Copilot |
| `.vscode/settings.json` → `github.copilot.chat.codeGeneration.instructions` | VS Code Copilot |
| `CONVENTIONS.md` / `.aider.conf.yml` | aider |
| `CONTRIBUTING.md` | General project conventions |
| `.editorconfig` | Editor formatting rules |

### Step 2: Analyze the codebase for anything not covered by existing docs

Scan real code to discover patterns. Before writing each spec file:
- Find 2-3 real examples of each pattern in the codebase.
- Reference real file paths (not hypothetical ones).
- Document anti-patterns the team clearly avoids.

### Step 3: Document reality, not ideals

**Critical**: write what the code *actually does*, not what it should do.
Sub-agents match the spec, so aspirational patterns that don't exist in the
codebase will cause sub-agents to write code that looks out of place.

If the team has known tech debt, document the current state — improvement
is a separate conversation, not a bootstrap concern.

---

## Quick explainer of the runtime (share when they ask "why do we need spec at all")

- Every AI coding task spawns two sub-agents: `trellis-implement` (writes
  code) and `trellis-check` (verifies quality).
- Each task has `implement.jsonl` / `check.jsonl` manifests listing which
  spec files to load.
- The platform hook auto-injects those spec files + the task's `prd.md`
  into every sub-agent prompt, so the sub-agent codes/reviews per team
  conventions without anyone pasting them manually.
- Source of truth: `.trellis/spec/`. That's why filling it well now pays
  off forever.

---

## Completion

完成记录（2027-01-02）：

- 依据 `README.md`、`docs/ARCHITECTURE.md`、`CONTRIBUTING.md`、`SECURITY.md`、`scripts/build.sh`、
  `scripts/test.sh`、`tests/package.py`、`.github/workflows/ci.yml` 及 Java/JS 源码的实际模式填写。
- 两个层共 20 个规范文件（backend 11、frontend 9），`index.md` 与最终文件集一致；
  已检查无模板占位符、内部链接全部存在。
- 本机没有 Android SDK，未执行 APK 构建；测试入口与打包检查要求已写入
  `backend/quality-guidelines.md` 和 `frontend/quality-guidelines.md`。
- 初始化只新增 Trellis 相关文件，未修改应用源码；`trellis init --dsh -u xiangan666` 生成了
  `.trellis/`、`.dsh/`、`.agents/`、`AGENTS.md` 和 `.gitattributes`。

When the developer confirms the checklist items above are done with real
examples (not placeholders), guide them to run:

```bash
python3 ./.trellis/scripts/task.py finish
python3 ./.trellis/scripts/task.py archive 00-bootstrap-guidelines
```

After archive, every new developer who joins this project will get a
`00-join-<slug>` onboarding task instead of this bootstrap task.

---

## Suggested opening line

"Welcome to Trellis! Your init just set me up to help you fill the project
spec — a one-time setup so every future AI session follows the team's
conventions instead of writing generic code. Before we start, do you have
any existing convention docs (CLAUDE.md, .cursorrules, CONTRIBUTING.md,
etc.) I can pull from, or should I scan the codebase from scratch?"
