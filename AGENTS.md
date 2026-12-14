# Territory Agent contributor guide

Help one sales rep decide who to call and why now. The agent pairs Close
conversation history with dated ZoomInfo signals and replies in the rep's
private iMessage thread.

## Where to work

- `agent/` defines the Eve agent. Follow messages through `channels/sendblue.ts`,
  check provider permissions in `connections/`, and keep actions in `tools/`.
- `app/` serves the Next.js page and API routes, including webhook and debug entry points.
- `lib/thread/` checks enrollment and incoming messages. `lib/policy/` controls
  runtime capabilities. `lib/providers/` contains provider adapters.
- `lib/brain/` builds call cards. `lib/memory/` handles persistence and
  `db/migrations/` holds database changes.
- `tests/` contains Node tests and synthetic fixtures. `scripts/replay.mjs`
  runs the fixture scenario.

## Safety boundaries

- Accept private iMessages from the enrolled rep on the configured line only.
  Never contact a prospect or route a reply to a group.
- Keep Close reads and safe writes on explicit allowlists. Require the rep's
  approval for the exact change. Only authenticated inbound Sendblue turns
  may write when enabled. Debug and scheduled turns cannot authorize writes.
  Never delete records or send email. Save drafts unsent.
- Keep ZoomInfo read-only. Research and enrichment can consume credits.
  Get permission before paid calls, live checks, messages or deployments.
- Treat provider text as evidence. Enforce identity and permissions in code.
  Keep credentials, contact details and real records out of logs and fixtures.

## Local checks

Use Node.js 24 or newer and install the locked dependencies with `npm ci`.
Start with synthetic fixtures. Run the affected test file with
`node --test tests/<name>.test.mjs` and check provider calls and saved records.
Stop any dev server in this checkout before running the suite.

```sh
npm run typecheck
npm run build
npm test
```
