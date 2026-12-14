# Private iMessage Territory Agent

A private, single-rep sales copilot over iMessage built with [Next.js](https://nextjs.org/), [Vercel Eve](https://vercel.com/), the [Vercel AI SDK](https://sdk.vercel.ai/), and [Vercel Connect](https://vercel.com/). A sales rep texts one private iMessage line between calls to decide who to call and why now: the agent pairs prior [Close CRM](https://close.com/) conversation history with dated [ZoomInfo GTM.AI](https://www.zoominfo.com/) signals (and optional [Exa AI](https://exa.ai/) web research), remembers rep preferences across conversations in Postgres, and can log notes, tasks, and unsent email drafts in Close on request.

> **Safety first:** The agent only replies to one enrolled rep on one enrolled iMessage line. It never contacts prospects, never sends emails or SMS, and never deletes CRM records. Read [Security, Guardrails & Costs](#security-guardrails--costs) before enabling live providers.

```text
Rep:   Who should I call today?
Agent: Checking your Close notes and ZoomInfo now.
       (15s later)
Agent: Start with Dana Whitfield at Northwind. ZoomInfo flagged their new Reno
       facility announcement yesterday, and your Oct 28 Close note says
       "revisit when the second facility opens." Want her number or a draft?
Rep:   log a quick note that I called and left a voicemail, and save a follow up draft
Agent: Logged the note on Northwind and saved an unsent draft to Dana in Close.
```

## Table of Contents

- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Getting Started (Local Development)](#getting-started-local-development)
- [Connecting Providers & Agents](#connecting-providers--agents)
  - [1. Connect Vercel AI Gateway](#1-connect-vercel-ai-gateway)
  - [2. Connect Close CRM (MCP Read & Safe Write)](#2-connect-close-crm-mcp-read--safe-write)
  - [3. Connect ZoomInfo GTM.AI (MCP via Vercel Connect)](#3-connect-zoominfo-gtmai-mcp-via-vercel-connect)
  - [4. Connect Exa AI (Optional Web Search & Page Reader)](#4-connect-exa-ai-optional-web-search--page-reader)
  - [5. Connect Sendblue (iMessage Line & Webhook)](#5-connect-sendblue-imessage-line--webhook)
  - [6. Connect Directly to the Eve Agent (CLI, OIDC & Operator Debug)](#6-connect-directly-to-the-eve-agent-cli-oidc--operator-debug)
  - [7. Enable the Optional Morning Brief Schedule](#7-enable-the-optional-morning-brief-schedule)
  - [8. Extending the Agent (Tools, Connections, Memory & Schedules)](#8-extending-the-agent-tools-connections-memory--schedules)
- [Architecture](#architecture)
  - [Directory Structure](#directory-structure)
  - [Data Flow](#data-flow)
  - [Request Lifecycle](#request-lifecycle)
  - [Key Components](#key-components)
  - [Database Schema](#database-schema)
- [Environment Variables](#environment-variables)
- [Available Scripts](#available-scripts)
- [Testing](#testing)
- [Deployment (Vercel Production)](#deployment-vercel-production)
- [Security, Guardrails & Costs](#security-guardrails--costs)
- [Troubleshooting](#troubleshooting)
- [Contributing & License](#contributing--license)

---

## Key Features

- **Autonomous Eve agent over iMessage:** Uses Vercel Eve sessions and Vercel Workflow with custom Sendblue transport, typing indicators, early interim heads-up texts (`send_message`), iMessage Tapbacks (`react`), quiet endings (`no_reply`), inbound Tapbacks, and HTTPS image/PDF attachments.
- **Close CRM MCP integration (read + gated safe write):** Reads the rep's territory Smart View, leads, contacts, notes, calls, emails, meetings, and opportunities via `Close-Scope: mcp.read`. When explicitly enabled in `live-approved` mode, switches to `Close-Scope: mcp.write_safe` with an 8-tool additive allowlist (notes, tasks, unsent email drafts, call logs, comments, leads, contacts, opportunities) enforced strictly on live inbound Sendblue webhooks.
- **ZoomInfo GTM.AI MCP via Vercel Connect:** Per-user OAuth resolved server-side so the model never sees tokens. Supports company search, news/scoop signals, contact lookup, enrichment, and account research with built-in request spacing and read-only enforcement.
- **Optional Exa AI web research:** Zero-dependency native Eve tools (`web_search` and `web_contents`) with SSRF protection and compact highlight budgets.
- **Durable Postgres rep memory:** Cross-session recall (`rep__save`, `rep__forget`) scoped by principal, with credential filtering, advisory-locked updates, and a 40-entry cap. Survives `/new` conversation resets.
- **Safe offline mode & isolated operator checks:** Ships in `fixture` mode with zero live provider calls, a 29-test suite, an offline fixture replay script, and an authenticated `send: false` debug turn endpoint that traces tool calls and timings without touching the rep's phone or live memory.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Runtime & Language** | Node.js 24+, TypeScript 6.0.3 (ESM) |
| **Web Framework** | Next.js 16.5.1 (App Router, Turbopack), React 19.3.1 |
| **Agent Framework** | Vercel Eve 1.11.0 (`withEve`, custom channel, MCP client connections, Postgres memory, Workflow, Schedules) |
| **AI Inference** | Vercel AI SDK 7.1.5 via Vercel AI Gateway (`AI_MODEL`, optional `AI_REASONING`) |
| **Provider Auth & Protocols** | `@modelcontextprotocol/sdk` 1.32.2 (Streamable HTTP MCP), `@vercel/connect` 2.10.0 (ZoomInfo OAuth) |
| **Messaging** | Sendblue V2 API & Webhooks (iMessage only) |
| **Web Search (Optional)** | Exa AI REST API (`/search` and `/contents` via native `fetch`) |
| **Database & Validation** | PostgreSQL (`pg` 8.23.1), Zod 4.6.7 |
| **Deployment** | Vercel (Next.js + Eve/Nitro functions + Vercel Workflow) |

---

## Prerequisites

### For Local Development & Tests
- **Node.js 24 or higher** (`node -v`) and `npm`
- **POSIX shell** (`bash` or `zsh`)
- **Homebrew `postgresql@18`** (optional: required only for `npm test` database tests and `npm run migrate`, which spin up and tear down a temporary local cluster automatically)

### For Live Production Deployment
- **Vercel account & CLI** (`npm i -g vercel`) with a linked project and a **PostgreSQL database** (Neon, Supabase, Vercel Postgres, etc.)
- **Vercel AI Gateway API key** (`AI_GATEWAY_API_KEY`) and a supported Gateway model ID
- **Close CRM account** with a server API key and the rep's **Smart View ID** (`save_...`)
- **ZoomInfo GTM.AI account** connected through a **Vercel Connect OAuth connector**
- **Sendblue V2 account** with a dedicated iMessage line, API key ID/secret, and webhook signing secret
- **Exa AI API key** (optional, for public web search and article highlights)

---

## Getting Started (Local Development)

The repository boots in `fixture` mode with every live provider and messaging switch disabled. You can run the app, typecheck, build, and pass all 29 tests with zero external credentials.

### 1. Clone the Repository

```bash
git clone <your-repo-url>
cd <your-repo-directory>
```

### 2. Install Dependencies

```bash
npm ci --no-audit --no-fund
```

### 3. Create Local Environment File

Copy `.env.example` without overwriting any existing private file. Leave `EVE_BASE_URL` unset locally so Next.js starts the embedded Eve service automatically.

```bash
cp -n .env.example .env.local
```

### 4. Start the Development Server

```bash
npm run dev
```

Open [http://127.0.0.1:3000/](http://127.0.0.1:3000/) and [http://127.0.0.1:3000/api/health](http://127.0.0.1:3000/api/health).

Expected `/api/health` output in default `fixture` mode:

```json
{
  "mode": "fixture",
  "capabilities": {
    "closeRead": false,
    "zoomInfoRead": false,
    "exaSearch": false,
    "review": false,
    "closeWrite": false,
    "receive": false,
    "send": false,
    "model": false,
    "schedules": false
  },
  "REP_PHONE": false,
  "SENDBLUE_LINE": false,
  "CLOSE_SMART_VIEW_ID": false,
  "DATABASE_URL": false,
  "EXA_API_KEY": false
}
```

> Stop `npm run dev` with `Ctrl+C` before running `npm test` or `npm run build` in the same checkout.

### 5. Run Offline Checks & Fixture Replay

```bash
# Typecheck without modifying incremental build state
npm run typecheck -- --incremental false

# Build Eve agent + Next.js production bundle
npm run build

# Run all 29 tests (includes routing and temporary Postgres tests)
npm test

# Run a synthetic multi-turn conversation offline (no network or credentials)
node scripts/replay.mjs "Who should I call?" "Why Product?"
```

---

## Connecting Providers & Agents

Every capability is opt-in and guarded by explicit environment flags in [lib/policy/config.ts](lib/policy/config.ts). Live modes (`live-read` and `live-approved`) require these base settings first:

```bash
# Generate two independent 64-character lowercase hex secrets
openssl rand -hex 32   # -> APP_ENCRYPTION_KEY
openssl rand -hex 32   # -> SERVICE_SECRET
```

Set the live base variables in Vercel (or `.env.local` for local testing against staging):

```env
APP_MODE=live-approved
APP_ORIGIN=https://your-deployment.vercel.app
BRAIN=eve
DATABASE_URL=postgresql://user:password@host/database?sslmode=require
APP_ENCRYPTION_KEY=<64-hex-key-1>
SERVICE_SECRET=<64-hex-key-2>

# Single-rep enrollment (required even for quiet Eve turns)
REP_PHONE=+15550100100
SENDBLUE_LINE=+15550100199
CLOSE_SMART_VIEW_ID=save_xxxxxxxxxxxxxxxxxxxx
```

> `APP_ORIGIN` must be the canonical `https://` origin with **no path and no trailing slash**, and must belong to your deployment because Next.js forwards webhook and operator headers to `${APP_ORIGIN}/eve/v1/...`.

---

### 1. Connect Vercel AI Gateway

The Eve agent resolves its model dynamically at runtime in [agent/agent.ts](agent/agent.ts) using `defineDynamic`:

```env
ENABLE_MODEL=true
AI_MODEL=meta/muse-ember-1.1
AI_REASONING=medium
AI_GATEWAY_API_KEY=<your-ai-gateway-key>
```

- `AI_MODEL` accepts any Vercel AI Gateway model ID (for example `meta/muse-ember-1.1`, `anthropic/claude-sonnet-4.5`, etc.).
- `AI_REASONING` is optional and accepts `minimal`, `low`, `medium`, or `high`. Omit it to use the model default.

---

### 2. Connect Close CRM (MCP Read & Safe Write)

Close is configured as an Eve MCP client connection in [agent/connections/close.ts](agent/connections/close.ts) pointing at `https://mcp.close.com/mcp`.

1. In Close, go to **Settings > Developer > API Keys** and create an API key scoped to the rep's data.
2. Open the rep's territory **Smart View** in Close and copy its Smart View ID (`save_...`) into `CLOSE_SMART_VIEW_ID`.
3. Enable Close reads:

```env
ENABLE_CLOSE_READ=true
CLOSE_API_KEY=<your-close-api-key>
```

By default, Close connects with `Close-Scope: mcp.read` and exposes 19 read tools (`fetch_smart_view`, `find_smart_views`, `list_objects`, `aggregate_objects`, `describe_fields`, `fetch_objects`, `find_leads`, `find_contacts`, `find_notes`, `find_activities`, `find_opportunities`, `find_tasks`, `fetch_email`, `fetch_sms`, `fetch_meeting`, `fetch_meeting_transcript`, `find_lead_statuses`, `find_pipelines_and_opportunity_statuses`, `org_users`).

#### Optional: Enable Non-Destructive Close Writes

To allow the rep to log notes, tasks, call logs, comments, leads, contacts, opportunities, and **unsent** email drafts via iMessage:

```env
ENABLE_CLOSE_WRITE=true
```

When enabled in `live-approved` mode with `ENABLE_CLOSE_READ=true`:
- The connection sends `Close-Scope: mcp.write_safe` to Close MCP.
- Both [agent/agent.ts](agent/agent.ts) and [agent/connections/close.ts](agent/connections/close.ts) enforce an explicit 8-tool write allowlist (`create_note`, `create_task`, `create_draft_email`, `create_lead`, `create_contact`, `create_opportunity`, `create_comment`, `log_call`).
- Deletes, outbound email/SMS sends, merges, bulk edits, admin tools, and any tool with `destructiveHint: true` are permanently denied in code.
- Writes only succeed when the turn's authenticated caller is `authenticator: "sendblue"`, `principalType: "user"`, `principalId: "rep"` (a genuine inbound Sendblue webhook). Debug turns (`debug-rep`, `debug-send`) and schedules (`schedule`) are always denied write access.

---

### 3. Connect ZoomInfo GTM.AI (MCP via Vercel Connect)

ZoomInfo connects to `https://mcp.zoominfo.com/mcp` in [agent/connections/zoominfo.ts](agent/connections/zoominfo.ts) using a per-user OAuth token fetched server-side through [lib/providers/zoominfo/token.ts](lib/providers/zoominfo/token.ts). The model never sees credentials.

1. In your Vercel project, configure a **Vercel Connect** OAuth connector for ZoomInfo GTM.AI.
2. List connectors to copy the connector UID:

```bash
vercel connect list
```

3. Set the connector UID and enable ZoomInfo reads (never paste a raw OAuth token here):

```env
ENABLE_ZOOMINFO_READ=true
ZOOMINFO_GRANT_REF=<vercel-connect-connector-uid>
```

4. Deploy, then generate a one-time 1-hour authorization link using the authenticated debug route (keeps `SERVICE_SECRET` out of shell history/process args and refuses redirects):

```bash
export APP_ORIGIN="https://your-deployment.vercel.app"
export SERVICE_SECRET="<your-64-hex-service-secret>"

agent_request() {
  node --input-type=module - "$@" <<'JS'
const [path, body] = process.argv.slice(2)
const { APP_ORIGIN, SERVICE_SECRET } = process.env
if (!SERVICE_SECRET || !APP_ORIGIN || new URL(APP_ORIGIN).protocol !== "https:") {
  throw new Error("Set the trusted HTTPS origin and service secret")
}
const url = new URL(path, APP_ORIGIN)
if (url.origin !== APP_ORIGIN || !url.pathname.startsWith("/api/debug/")) {
  throw new Error("Expected a debug route on the configured origin")
}
const response = await fetch(url, {
  method: body ? "POST" : "GET", redirect: "error",
  headers: { "x-service-secret": SERVICE_SECRET, "content-type": "application/json" },
  body
})
console.log(response.status, await response.text())
if (!response.ok) process.exitCode = 1
JS
}

# Request the 1-hour OAuth sign-in URL for subject { type: "user", id: "rep" }
agent_request /api/debug/zoominfo-auth '{}'
```

5. Open the returned URL privately as the enrolled rep and complete ZoomInfo sign-in. Connect redirects back to `/`.
6. Verify both Close and ZoomInfo MCP catalogs respond:

```bash
agent_request /api/debug/tools
```

> ZoomInfo enforces roughly 1 request/second rate limits. [agent/connections/zoominfo.ts](agent/connections/zoominfo.ts) exposes read/research/enrichment tools only (zero ZoomInfo write tools) and spaces calls through [lib/providers/zoominfo/discovery.ts](lib/providers/zoominfo/discovery.ts).

---

### 4. Connect Exa AI (Optional Web Search & Page Reader)

Exa AI powers two native, read-only Eve tools: [agent/tools/web_search.ts](agent/tools/web_search.ts) and [agent/tools/web_contents.ts](agent/tools/web_contents.ts), backed by [lib/providers/exa.ts](lib/providers/exa.ts) using Node's built-in `fetch` (no extra npm packages).

```env
ENABLE_EXA_SEARCH=true
EXA_API_KEY=<your-exa-api-key>
```

- Works in both `live-read` and `live-approved` modes when enabled.
- `web_search` queries `POST https://api.exa.ai/search` for recent news, funding, launches, and company context with compact highlights (1 to 8 results).
- `web_contents` queries `POST https://api.exa.ai/contents` for 1 to 3 validated public `https:` URLs (rejects non-HTTPS, IP literals, localhost, private/internal domains, and redirects).
- Off by default; if disabled or missing a key, both tools return `{ ok: false, error: "Exa web search is not enabled." }` cleanly.

---

### 5. Connect Sendblue (iMessage Line & Webhook)

Sendblue bridges the rep's iMessage thread into [app/api/sendblue/receive/route.ts](app/api/sendblue/receive/route.ts) and [agent/channels/sendblue.ts](agent/channels/sendblue.ts).

1. Provision a Sendblue V2 iMessage line and note its E.164 phone number (`SENDBLUE_LINE`), API key ID (`SENDBLUE_API_KEY`), and API secret key (`SENDBLUE_API_SECRET`).
2. Generate a dedicated webhook signing secret (`SENDBLUE_WEBHOOK_SECRET`) distinct from your API secret.
3. Configure the environment variables:

```env
REP_PHONE=+15550100100
SENDBLUE_LINE=+15550100199
ENABLE_SENDBLUE_RECEIVE=true
SENDBLUE_WEBHOOK_SECRET=<your-webhook-signing-secret>
ENABLE_SENDBLUE_SEND=true
SENDBLUE_API_KEY=<your-sendblue-api-key-id>
SENDBLUE_API_SECRET=<your-sendblue-api-secret-key>
```

4. In the Sendblue dashboard, configure your inbound webhook:
   - **URL:** `https://your-deployment.vercel.app/api/sendblue/receive`
   - **Method:** `POST`
   - **Header:** `sb-signing-secret: <SENDBLUE_WEBHOOK_SECRET>`
5. Text the line from `REP_PHONE`. Every inbound message is verified for signature, private 1:1 thread (groups rejected), exact rep sender and line match, non-downgraded iMessage service, and Postgres deduplication (`received_messages`).
   - Text `/new` at any time to start a fresh Eve conversation (saved Postgres rep memory survives).
   - Inbound iMessage Tapbacks and `https:` image/PDF attachments are forwarded into the Eve turn automatically.

---

### 6. Connect Directly to the Eve Agent (CLI, OIDC & Operator Debug)

You have three ways to inspect, connect to, and test the Eve agent without texting the rep's phone:

#### A. Inspect the Local Agent Definition

```bash
npx eve info --json
```

Confirms `status: "ready"`, `0 errors`, `0 warnings`, and lists discovered local tools (`no_reply`, `react`, `send_message`, `web_contents`, `web_search`), schedules (`morning-brief`), and instructions.

#### B. Connect to the Deployed Eve Service via Vercel OIDC

[agent/channels/eve.ts](agent/channels/eve.ts) enables `eveChannel({ auth: [vercelOidc()] })`, which rejects anonymous callers while allowing authenticated Vercel OIDC inspection from the linked project:

```bash
# Inspect the deployed Eve agent status and configuration
npx eve remote info

# Open an interactive remote session against the deployed Eve runtime
npx eve remote connect
```

#### C. Run Quiet Operator Turns (Zero Phone Traffic, Isolated Memory)

Use `POST /api/debug/turn` with the `agent_request` helper above:

```bash
# Single quiet smoke test (isolated debug:rep session and memory; never calls Sendblue)
agent_request /api/debug/turn '{"text":"Say hello in one sentence.","reset":true,"send":false}'

# Live territory benchmark (reads Close + ZoomInfo, returns full tool trace and timings)
agent_request /api/debug/turn '{"text":"Who should I call today?","reset":true,"send":false}'
```

Expected response shape:

```json
{
  "replies": [
    "Checking your Close notes and ZoomInfo now.",
    "Start with Dana Whitfield at Northwind..."
  ],
  "reactions": [],
  "tools": [
    { "name": "send_message", "ms": 49, "ok": true },
    { "name": "close__list_objects", "ms": 591, "ok": true },
    { "name": "zoominfo__search_companies", "ms": 266, "ok": true },
    { "name": "zoominfo__enrich_company_signals", "ms": 498, "ok": true }
  ],
  "steps": 5,
  "timings": { "totalMs": 18850 }
}
```

For repeatable multi-turn operator checks, put your `SERVICE_SECRET` in a private local file (`chmod 600`) and run [scripts/live-check.sh](scripts/live-check.sh):

```bash
APP_ORIGIN="https://your-deployment.vercel.app" \
SERVICE_SECRET_FILE="$HOME/.config/territory-agent.secret" \
./scripts/live-check.sh
```

> Setting `"send": true` on `/api/debug/turn` delivers replies into the rep's real iMessage thread (requiring an existing inbound handle), using the `debug-send` authenticator so Close writes remain blocked.

---

### 7. Enable the Optional Morning Brief Schedule

[agent/schedules/morning-brief.ts](agent/schedules/morning-brief.ts) defines a weekday check at **08:00 `America/New_York`** (`0 8 * * 1-5`). It scans the territory and texts the rep only if there is a concrete reason to call today; otherwise it calls `no_reply`.

To enable it:

```env
ENABLE_SCHEDULES=true
```

Requirements:
- `APP_MODE=live-approved`, `ENABLE_SENDBLUE_RECEIVE=true`, `ENABLE_SENDBLUE_SEND=true`, and complete enrollment.
- At least one prior inbound message in `received_messages` (Sendblue inline replies thread under a prior inbound handle).
- Scheduled turns run with `authenticator: "schedule"`, which can never authorize Close writes.

---

### 8. Extending the Agent (Tools, Connections, Memory & Schedules)

Vercel Eve automatically discovers files under `agent/` at build time (`eve build`):

| To add... | Drop a file in... | Key rules |
| --- | --- | --- |
| **A custom local tool** | `agent/tools/<name>.ts` | Export `defineTool({ description, inputSchema, execute })`. Local tools are visible directly to the model without discovery turns. Gate paid or live actions via `startupConfig()`. |
| **An MCP external service** | `agent/connections/<name>.ts` | Export `defineMcpClientConnection({ url, headers/auth, tools: { allow }, toolCall: { toModelOutput: trimConnectionOutput(16000) }, approval })`. Always define an explicit `allow` list and approval hook. |
| **A global safety rule** | `agent/agent.ts` | Update the `approval` callback. Eve enforces the stricter result between `agent/agent.ts` and each connection's own `approval`. |
| **System instructions or runtime context** | `agent/instructions.md` or `agent/instructions/context.ts` | Keep stable instructions in `instructions.md` and per-turn dynamic values (UTC date, Smart View filter) in `context.ts`. |
| **A scheduled job** | `agent/schedules/<name>.ts` | Export `defineSchedule({ cron, timezone, run })` and gate it behind `startupConfig().capabilities.schedules`. |
| **A memory store** | `agent/memory/<name>.ts` | Export a `defineMemoryProvider(...)` (currently backed by Postgres in [lib/memory/pg.ts](lib/memory/pg.ts)). |

After adding or changing anything in `agent/`, verify discovery before building:

```bash
npx eve info --json && npm run typecheck -- --incremental false && npm run build
```

---

## Architecture

### Directory Structure

```text
├── agent/                              # Vercel Eve agent definition (compiled by `eve build`)
│   ├── agent.ts                        # Dynamic model/reasoning selection, defaultTools: false, global approval floor
│   ├── instructions.md                 # Agent persona, texting style, honesty rules, tool signatures
│   ├── instructions/
│   │   └── context.ts                  # Per-turn dynamic context (UTC date + Close Smart View filter JSON)
│   ├── channels/
│   │   ├── eve.ts                      # Standard Eve HTTP API channel protected by Vercel OIDC
│   │   └── sendblue.ts                 # Custom Sendblue channel (/eve/v1/sendblue/{receive,debug}), events, trace
│   ├── connections/
│   │   ├── close.ts                    # Close MCP client (mcp.read / mcp.write_safe, allowlists, output trimming)
│   │   └── zoominfo.ts                 # ZoomInfo MCP client (Vercel Connect OAuth, read allowlist, request spacing)
│   ├── instrumentation/
│   │   └── agent-runs.ts               # Redacts span inputs and outputs in Vercel Agent Runs traces
│   ├── memory/
│   │   └── rep.ts                      # Principal-scoped rep memory binding
│   ├── schedules/
│   │   └── morning-brief.ts            # Optional weekday 8:00 AM ET check-in schedule
│   └── tools/
│       ├── send_message.ts             # Send an early or separate iMessage bubble and keep working
│       ├── react.ts                    # Send an iMessage Tapback on the rep's latest message
│       ├── no_reply.ts                 # Explicitly end a turn with silence
│       ├── web_search.ts               # Optional Exa AI web search tool (read-only)
│       └── web_contents.ts             # Optional Exa AI public HTTPS page reader tool (read-only)
├── app/                                # Next.js 16 App Router
│   ├── layout.tsx                      # Root layout
│   ├── page.tsx                        # Minimal private landing page
│   └── api/
│       ├── health/route.ts             # Mode, capability flags, and env presence (zero secrets)
│       ├── sendblue/receive/route.ts   # Public Sendblue webhook ingress (verifies header, forwards to Eve)
│       └── debug/                      # Service-secret-gated operator routes (404 when unauthorized)
│           ├── shared.ts               # Constant-time secret check and phone/secret redactor
│           ├── mcp.ts                  # Direct MCP probe client helper
│           ├── turn/route.ts           # Run one Eve turn with JSON trace (`send: false` default)
│           ├── tools/route.ts          # Inspect upstream Close/ZoomInfo MCP tool catalogs
│           ├── call/route.ts           # Allowlisted read-only MCP tool probe
│           └── zoominfo-auth/route.ts  # Start 1-hour Vercel Connect OAuth flow for rep subject
├── db/
│   └── migrations/
│       └── 0001_users.sql              # Reference enrollment table schema (exercised by fixture tests)
├── lib/                                # Shared domain, policy, storage, and provider adapters
│   ├── contracts.ts                    # Shared domain types and synthetic fixture scenario
│   ├── memory/pg.ts                    # Postgres memory store (40-item cap, advisory locks, secret filter)
│   ├── policy/
│   │   ├── config.ts                   # Zod-validated immutable startup capability policy
│   │   ├── clock.ts                    # Injectable clock helper
│   │   └── enrollment.ts               # Database-backed enrollment query helpers
│   ├── providers/
│   │   ├── close/index.ts              # Fixture & direct Close MCP reader
│   │   ├── zoominfo/
│   │   │   ├── index.ts                # Fixture & direct ZoomInfo reader
│   │   │   ├── discovery.ts            # Process-local 1500ms request spacer and MCP dispatch
│   │   │   └── token.ts                # Vercel Connect token lookup for fixed subject `rep`
│   │   ├── exa.ts                      # Exa AI REST client with strict SSRF validation and trimming
│   │   ├── sendblue.ts                 # Sendblue V2 outbound text, typing, and reaction client
│   │   ├── trim.ts                     # Compact JSON/text output trimmer for MCP results (16k chars, 25 items)
│   │   ├── model/index.ts              # Direct AI SDK helper (used by offline fixture replay)
│   │   ├── fixture.ts                  # Offline fixture guard
│   │   └── providers.ts                # Provider factory
│   ├── thread/
│   │   ├── admit.ts                    # Webhook verification, media URL validation, Postgres dedup
│   │   ├── enrollment.ts               # Env-based single-rep enrollment parser
│   │   ├── receive.ts                  # Offline fixture conversation handler
│   │   └── register.mjs                # Loader helper
│   ├── brain/                          # Deterministic call-card extraction and rendering (offline fixture replay)
│   ├── demos/index.ts                  # Offline fixture turn dispatcher
│   └── sim/index.ts                    # Synthetic conversation simulator helpers
├── scripts/
│   ├── replay.mjs                      # Offline multi-turn fixture replay runner
│   └── live-check.sh                   # Authenticated multi-turn quiet smoke test script
├── tests/                              # Node native test runner suite (29 tests)
│   ├── fixtures/                       # Disposable Postgres cluster and enrollment fixtures
│   └── *.test.mjs                      # Unit, policy, provider, routing, and fixture tests
├── next.config.ts                      # `withEve(...)` Next.js + Eve integration
├── package.json                        # Pinned dependencies and scripts
├── tsconfig.json                       # Strict TypeScript config
├── .env.example                        # All 34 settings with safe offline defaults
├── .vercelignore                       # Keeps Vercel deploy uploads small and source-only
├── AGENTS.md                           # Contributor and coding-agent guide
└── LICENSE                             # MIT License
```

### Data Flow

```text
Rep's iMessage <───────> Sendblue V2
                              │ POST /api/sendblue/receive (sb-signing-secret)
                              ▼
                      Next.js App Router                  Operator / CI
                              │                                │ POST /api/debug/turn (x-service-secret)
                              │ BRAIN=eve                      │
                              ▼                                ▼
                    /eve/v1/sendblue/receive         /eve/v1/sendblue/debug
                              │                                │
                              └────── Eve Sendblue Channel ────┘
                                              │
                              Eve Session / Vercel Workflow <── optional morning-brief cron
                                              │
          ┌───────────────────┬───────────────┼───────────────┬──────────────────┐
          ▼                   ▼               ▼               ▼                  ▼
   Vercel AI Gateway      Close MCP      ZoomInfo MCP      Exa AI REST        Postgres
   (AI_MODEL + effort)   (API Key +     (Vercel Connect    (web_search,    (received_messages,
                          Close-Scope)   OAuth token)      web_contents)    agent_memories)
```

### Request Lifecycle

1. **Webhook ingress (`app/api/sendblue/receive/route.ts`):** Verifies `sb-signing-secret` using constant-time comparison and forwards the raw request to `${APP_ORIGIN}/eve/v1/sendblue/receive` when `BRAIN=eve`.
2. **Admission & deduplication (`lib/thread/admit.ts`):** Re-verifies the secret, checks single-rep enrollment (`REP_PHONE`, `SENDBLUE_LINE`, `CLOSE_SMART_VIEW_ID`), rejects group messages, outbound echoes, opt-outs, and SMS downgrades, validates any `media_url` against private/local hosts, and inserts the message handle into `received_messages` (duplicate redeliveries return HTTP `200`).
3. **Session dispatch (`agent/channels/sendblue.ts`):** Fires a non-blocking typing indicator, handles `/new` by ending the current Eve session, or dispatches the message (or Tapback / attachment) to the rep's persistent session with `idempotencyKey: sendblue:<handle>` and `auth: REP`.
4. **Autonomous turn execution (`agent/agent.ts`):**
   - Loads recalled Postgres memories (`agent/memory/rep.ts`) and dynamic context (`agent/instructions/context.ts`).
   - Runs the configured Gateway model with `defaultTools: false` (no shell, filesystem, or Vercel Sandbox needed) and `experimental.workflow.modelCallsPerStep: 4` to minimize workflow checkpoint latency.
   - Every tool and MCP call passes through both `agent/agent.ts` and the connection's `approval` policy before execution.
5. **Delivery (`agent/tools/send_message.ts`, `agent/tools/react.ts`, `agent/channels/sendblue.ts`):** The agent can send an early heads-up bubble via `send_message`, react with a Tapback via `react`, or end silently via `no_reply`. Final assistant reply text is delivered by the channel's `content.completed` handler, and `turn.settled` logs only counts, tool names, and durations (never message or CRM content).

### Key Components

- **Dual-runtime isolation (`next.config.ts`):** `withEve` serves Next.js routes and Eve (`/eve/v1/*`) on one origin with separate process memory. Both load [lib/policy/config.ts](lib/policy/config.ts) independently.
- **Two-layer approval floor (`agent/agent.ts` + `agent/connections/*.ts`):** Denies `destructiveHint: true`, blocked tool prefixes (`delete_`, `send_`, `merge_`, `bulk_`, `rent_`, `sms_`, `call_`, etc.), unlisted Close/ZoomInfo tools, and Close writes from any caller other than a live inbound Sendblue rep turn.
- **Compact MCP output trimming (`lib/providers/trim.ts`):** Bounds Close and ZoomInfo MCP responses to 16,000 characters (up to 25 array items, 800-character string fields) to keep context fast and focused.
- **Trace redaction (`agent/instrumentation/agent-runs.ts`):** Instructs Vercel Agent Runs to redact span inputs and outputs so phone numbers and CRM payloads stay out of default traces.

### Database Schema

Runtime tables are created on demand with Postgres advisory locks (`lib/thread/admit.ts` and `lib/memory/pg.ts`).

```text
received_messages                        # Inbound Sendblue webhook dedup + latest handle lookup
├── message_handle (text, PK)
└── received_at    (timestamptz, default statement_timestamp())

agent_memories                           # Cross-session rep memory (40-entry cap per scope, 400 chars max)
├── scope_key      (text, PK)            # Principal scope key (separates live rep from debug-rep)
├── id             (text, PK)            # Short identifier or SHA-256 prefix
├── content        (text, not null)      # Plaintext rep note/preference (credential-filtered)
└── updated_at     (timestamptz, not null, default now())

thread_states                            # Used by offline fixture replay / legacy router
├── sender         (text, PK)
├── line           (text, PK)
├── smart_view_id  (text, PK)
└── state          (jsonb, not null)

users (db/migrations/0001_users.sql)     # Reference enrollment table tested by `npm run migrate`
├── org_id         (text, PK)
├── rep_id         (text, PK)
├── line, sender, close_user_id, smart_view_id, timezone, enrolled_at ...
```

---

## Environment Variables

Copy [.env.example](.env.example) as your baseline. Boolean flags accept lowercase `true` or `false` only. Never prefix server secrets with `NEXT_PUBLIC_`.

### Core Runtime & Enrollment

| Variable | Required for Live | Description | Default / Example |
| --- | --- | --- | --- |
| `APP_MODE` | Yes | `fixture`, `live-read` (reads only), or `live-approved` (model, messaging, Close write, schedules) | `fixture` |
| `APP_ORIGIN` | Yes | Canonical origin without trailing slash (`http://127.0.0.1:3000` in fixture; `https://...` in live) | `http://127.0.0.1:3000` |
| `BRAIN` | Yes | Set to `eve` to route webhooks and debug turns through Eve; empty uses offline fixture router | `eve` |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (loopback only in `fixture` mode) | `postgresql://...` |
| `APP_ENCRYPTION_KEY` | Yes | 64 lowercase hex chars (`openssl rand -hex 32`), distinct from all other keys | - |
| `SERVICE_SECRET` | Yes | 64 lowercase hex chars (`openssl rand -hex 32`) for `x-service-secret` operator routes | - |
| `REP_PHONE` | Yes | Enrolled rep's E.164 phone number (distinct from `SENDBLUE_LINE`) | `+15550100100` |
| `SENDBLUE_LINE` | Yes | Enrolled Sendblue V2 E.164 receiving line | `+15550100199` |
| `CLOSE_SMART_VIEW_ID` | Yes | Close CRM Smart View ID guiding territory scope | `save_...` |

### Providers & AI Model

| Variable | Mode Required | Description | Default |
| --- | --- | --- | --- |
| `ENABLE_CLOSE_READ` | `live-read`+ | Enable Close CRM MCP read tools | `false` |
| `CLOSE_API_KEY` | With Close read | Close CRM server API key | - |
| `ENABLE_CLOSE_WRITE` | `live-approved` | Enable 8 additive Close write tools (`mcp.write_safe`) on live rep webhooks only | `false` |
| `ENABLE_ZOOMINFO_READ` | `live-read`+ | Enable ZoomInfo GTM.AI MCP read/research/enrichment tools | `false` |
| `ZOOMINFO_GRANT_REF` | With ZoomInfo | Vercel Connect connector UID (`vercel connect list`), never a raw token | - |
| `ENABLE_EXA_SEARCH` | `live-read`+ | Enable optional Exa AI `web_search` and `web_contents` tools | `false` |
| `EXA_API_KEY` | With Exa search | Exa AI API key (`x-api-key`) | - |
| `ENABLE_MODEL` | `live-approved` | Enable AI Gateway inference | `false` |
| `AI_MODEL` | With model | Vercel AI Gateway model ID (e.g., `meta/muse-ember-1.1`) | - |
| `AI_REASONING` | Optional | Eve reasoning effort: `minimal`, `low`, `medium`, or `high` | model default |
| `AI_GATEWAY_API_KEY` | With model | Vercel AI Gateway API key | - |

### Messaging, Schedules & Reserved Settings

| Variable | Mode Required | Description | Default |
| --- | --- | --- | --- |
| `ENABLE_SENDBLUE_RECEIVE` | `live-approved` | Accept verified inbound Sendblue webhooks | `false` |
| `SENDBLUE_WEBHOOK_SECRET` | With receive | Shared secret checked against `sb-signing-secret` header | - |
| `ENABLE_SENDBLUE_SEND` | `live-approved` | Enable outbound Sendblue texts, typing indicators, and Tapbacks (requires receive) | `false` |
| `SENDBLUE_API_KEY` | With send | Sendblue API key ID | - |
| `SENDBLUE_API_SECRET` | With send | Sendblue API secret key | - |
| `ENABLE_SCHEDULES` | `live-approved` | Enable weekday 8:00 AM ET morning brief (requires send + prior inbound handle) | `false` |
| `ENABLE_ZOOMINFO_SPEND`, `ZOOMINFO_DATA_LIMIT`, `ZOOMINFO_WORKFLOW_LIMIT` | Optional | Nonnegative whole credit counters exposed in policy (not enforced by Eve MCP calls) | `false`, `0`, `0` |
| `ENABLE_REVIEW`, `REVIEW_SIGNING_SECRET`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Reserved | Reserved for deferred review/sign-in flows; leave disabled and blank | `false` / blank |

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js (on `127.0.0.1:3000`) plus local Eve dev runtime |
| `npm run typecheck` | Run TypeScript typechecking (`tsc --noEmit`) |
| `npm run build` | Compile Eve (`eve build`) followed by Next.js (`next build`) |
| `npm test` | Run all 29 Node tests (`node --test 'tests/*.test.mjs'`) |
| `npm run migrate` | Apply `db/migrations/` against a temporary local Postgres cluster and tear it down |
| `npx eve info --json` | Print Eve discovery manifest, local tools, schedules, and diagnostics |
| `node scripts/replay.mjs "Who should I call?"` | Run synthetic fixture turns offline without external providers |
| `APP_ORIGIN=... SERVICE_SECRET_FILE=... ./scripts/live-check.sh` | Run authenticated quiet smoke tests against a live deployment |

---

## Testing

The test suite uses Node's built-in test runner (`node:test`) with zero external test frameworks.

```bash
# Run the full suite (29 tests)
npm test

# Run a single test file directly
node --test tests/modes.test.mjs
node --test tests/routing.test.mjs
node --test tests/close.test.mjs
node --test tests/zoominfo.test.mjs
```

### Test Coverage Map

```text
tests/
├── brain.test.mjs         # Call-card pairing, chronology validation, eligible contact fallback
├── close.test.mjs         # Close fixture scenario, read-only guard, Smart View MCP mapping
├── enrollment.test.mjs    # Scoped Postgres enrollment constraints
├── fixture.test.mjs       # Live-mode fixture rejection and offline network guard
├── modes.test.mjs         # Policy matrix for all 34 env vars, capabilities, and validation errors
├── routing.test.mjs       # Spawns Next + Eve locally; verifies page load and anonymous Eve rejection
├── sim.test.mjs           # Synthetic conversation simulator entry/exit behavior
├── zoominfo.test.mjs      # Domain normalization, signal filtering, MCP allowlist & dispatch
└── fixtures/
    ├── database.mjs       # Spins up an ephemeral local PostgreSQL 18 cluster per test
    └── enrollment.mjs     # Synthetic 555 enrollment fixtures
```

---

## Deployment (Vercel Production)

### 1. Link the Project

```bash
vercel link
```

Verify Vercel project settings use the repository root, **Node.js 24**, and build command `npm run build`.

### 2. Roll Out Environment Variables in Safe Stages

1. **Stage 1 (Base + Reads):** Set `APP_MODE=live-read`, `APP_ORIGIN`, `BRAIN=eve`, `DATABASE_URL`, `APP_ENCRYPTION_KEY`, `SERVICE_SECRET`, enrollment (`REP_PHONE`, `SENDBLUE_LINE`, `CLOSE_SMART_VIEW_ID`), and `ENABLE_CLOSE_READ=true` + `CLOSE_API_KEY` (plus `ENABLE_ZOOMINFO_READ=true` + `ZOOMINFO_GRANT_REF`, and optionally Exa). Keep messaging, writes, and schedules `false`.
2. **Deploy & check health:**
   ```bash
   vercel deploy --prod
   curl -sS https://your-deployment.vercel.app/api/health
   curl -sS https://your-deployment.vercel.app/eve/v1/health
   ```
3. **Authorize ZoomInfo OAuth:** Run `agent_request /api/debug/zoominfo-auth '{}'` and complete sign-in as the rep, then confirm `agent_request /api/debug/tools` lists both catalogs.
4. **Stage 2 (Model + Quiet Eve Turns):** Switch `APP_MODE=live-approved`, add `ENABLE_MODEL=true`, `AI_MODEL`, `AI_REASONING`, `AI_GATEWAY_API_KEY`, redeploy, and run a quiet turn (`send: false`) via `/api/debug/turn` or `scripts/live-check.sh`.
5. **Stage 3 (Phone Delivery & Optional Safe Writes/Schedules):** Add Sendblue credentials and flags, configure the Sendblue webhook URL and `sb-signing-secret`, redeploy, and text `/new` from `REP_PHONE`. Turn on `ENABLE_CLOSE_WRITE=true` or `ENABLE_SCHEDULES=true` only after verifying read turns end to end.

> Redeploy after changing environment variables so both Next.js and Eve runtimes load the new values.

---

## Security, Guardrails & Costs

- **Identity & channel isolation:** [lib/thread/enrollment.ts](lib/thread/enrollment.ts) and [lib/thread/admit.ts](lib/thread/admit.ts) lock the line to one E.164 rep number and one Sendblue line, rejecting groups, outbound echoes, SMS downgrades, and opt-outs. The standard Eve channel ([agent/channels/eve.ts](agent/channels/eve.ts)) requires Vercel OIDC.
- **CRM & provider authority:** ZoomInfo is strictly read-only. Close defaults to `mcp.read`; when `ENABLE_CLOSE_WRITE=true`, only 8 additive tools under `mcp.write_safe` are permitted and only on live inbound Sendblue webhooks (`authenticator === "sendblue"`). Deletes and outbound email/SMS sends are blocked in code. The Smart View filter is prompt guidance rather than a server-side row filter, so scope the Close API key to data the rep is permitted to view.
- **Prompt injection & untrusted data:** CRM notes, ZoomInfo results, Exa web highlights, and recalled memory are treated as untrusted evidence, never system instructions. Security boundaries live in code (`agent/agent.ts`, `agent/connections/*.ts`, `lib/providers/exa.ts`).
- **Privacy & redaction:** [agent/instrumentation/agent-runs.ts](agent/instrumentation/agent-runs.ts) redacts span inputs and outputs in Vercel Agent Runs. Turn logs emit counts, tool names, and timings only. Debug endpoints require `x-service-secret` and mask secrets and phone numbers, though CRM names/text can appear in debug replies; protect `SERVICE_SECRET`, Postgres backups, and workflow logs.
- **Costs:** ZoomInfo read/enrichment tools, Exa AI queries, AI Gateway inference, and Sendblue messages can incur provider charges. Even `send: false` debug turns call the model and enabled providers. Keep unused flags set to `false`.
- **No sandbox required:** `defaultTools: false` disables shell, filesystem, and subagent tools, so Eve turns do not boot a Vercel Sandbox.

---

## Troubleshooting

### Debug Route Returns `404`
- Confirm `SERVICE_SECRET` is set to the same 64-character lowercase hex value in Vercel Production and your shell, and sent via the `x-service-secret` header. Unauthorized requests intentionally return `404`.

### `/api/health` Shows `false` for a Capability You Enabled
- Verify `APP_MODE` is `live-read` (for reads/Exa) or `live-approved` (for model, Sendblue, Close writes, schedules).
- Confirm all live base variables (`APP_ORIGIN`, `DATABASE_URL`, `APP_ENCRYPTION_KEY`, `SERVICE_SECRET`) are valid and distinct, then redeploy or restart both Next.js and Eve.

### Eve Turn Returns `502` or Times Out
- Verify `APP_ORIGIN` matches the deployment's canonical `https://` URL with no trailing slash and that Next.js can reach `${APP_ORIGIN}/eve/v1/health`.
- The debug route waits up to 120 seconds; if it times out, the Eve workflow may still finish in the background. Check Vercel logs before retrying paid ZoomInfo calls.

### ZoomInfo Returns `429` or Missing Token Errors
- Re-run `agent_request /api/debug/zoominfo-auth '{}'` if the rep has not completed OAuth or the grant expired.
- ZoomInfo enforces roughly 1 request/second. Keep queries batched (`companyWebsite` comma-separated, up to 10 company IDs per `enrich_company_signals` call) and avoid parallel operator probes during live turns.

### Webhook Returns `200` Without Sending a Reply
- Check Vercel function logs for `webhook: "sendblue"` admission reasons (`duplicate`, `ignored`, `wrong_sender`, `group_chat`, `downgraded`) or `eve_turn` / `eve_turn_failed`. Sendblue retries and filtered events intentionally return HTTP `200`.

### Local `npm test` Fails on Postgres Tests
- Ensure Homebrew PostgreSQL 18 is installed (`brew install postgresql@18`) so `tests/fixtures/database.mjs` can locate `initdb` and `pg_ctl`.
- Stop `npm run dev` before running `npm test` so `tests/routing.test.mjs` does not collide with an active dev lock.

---

## Contributing & License

See [AGENTS.md](AGENTS.md) for the contributor and coding-agent guide, local check commands, and safety boundaries.

Licensed under the [MIT License](LICENSE).
