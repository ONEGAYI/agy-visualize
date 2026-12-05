# agy-visualize

Antigravity 原生插件：基于 SEP-1865 MCP Apps，使 AI 可通过工具调用将自编 HTML/UI/可视化代码直接渲染到聊天内联卡片与侧栏画布中。

## 项目约定

- 所有文档、提交信息、PR 与 Issue 默认使用中文。
- `AGENTS.md` 为代理通用规则的单一事实源；`CLAUDE.md` 仅通过 `@AGENTS.md` 导入并附加专属规则。
- 涉及可执行行为的新增与修改遵循 TDD，先写契约/行为测试再实现。

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`ONEGAYI/agy-visualize`, via `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at repo root, created lazily). See `docs/agents/domain.md`.
