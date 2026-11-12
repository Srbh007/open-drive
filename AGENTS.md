# Open Drive — instructions for Codex and other coding agents

Before any change, read docs/rules.md, docs/architecture.md, docs/design.md and docs/performance.md. Check docs/memory.md. Work only from an approved plan in docs/task.md. Keep changes minimal.

- Every route is one `defineRoute(...)` call under `src/app/api/v1/` (see memory.md "Patterns to follow").
- A change to routes, models, tokens or budgets updates the matching docs file (and docs/openapi.json) in the same PR.
- Run `pnpm typecheck && pnpm lint && pnpm test && pnpm build` before saying a task is done.
