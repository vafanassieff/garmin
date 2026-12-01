# Working on Jarvis

This is the `jarvis` branch of a fork of vafanassieff/garmin: a personal Garmin dashboard, a web
app and an MCP server. This file is public; keep anything personal out of it.

- **Context first:** if `data/handoff/HANDOFF.md` exists (private, never in git), read it and
  `data/handoff/memory/` before anything else.
- **Git:** commit on `jarvis` or a feature branch, push to the `fork` remote only; never push to
  `origin` and never open a pull request upstream.
- **Gate:** `pnpm check && pnpm test && pnpm build`, all green before a push. Format only the files
  you touch with `pnpm exec oxfmt <files>`. Never run `pnpm fix`: its `--fix-dangerously` rewrites
  unrelated files.
- **Data:** `data/` holds private health data and session tokens. Tests and scripts never write
  into it (use temp copies), and nothing from it leaves for an outside service.
- **The running server:** never `pkill`/`killall` node by pattern; stop only processes you
  started, and use another port for test servers. Deployment and the single-writer rule:
  `deploy/README.md`.
- **Language:** code, comments and commits in English; UI text in French.
