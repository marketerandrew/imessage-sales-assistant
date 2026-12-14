import { defineChannel, POST, type MessageContent } from "eve/channels";
import { call, calls, emptySessionView, foldEvents, runs, turn, type SessionView } from "eve/events";
import type { Delivery } from "eve/sessions";
import type { Pool } from "pg";
import { authorized, redactor, turnBody } from "../../app/api/debug/shared";
import { startupConfig } from "../../lib/policy/config";
import { bindSender, bindSignals } from "../../lib/providers/sendblue";
import { admit, ensureTables, EVE_DEBUG_PATH, EVE_RECEIVE_PATH, finish, type Admitted } from "../../lib/thread/admit";
import { enrollment } from "../../lib/thread/enrollment";

// Transport only: it carries the rep's messages in and the agent's text out. How a reply is worded,
// whether it is one message or several, and whether to react are the agent's choices (agent/tools).
// handle: the rep's latest text, which replies thread under. bubbles: messages delivered this turn.
// quiet: a debug turn that must not reach the phone, so no messages, typing or tapback.
type State = { handle: string; bubbles: number; quiet: boolean };
type Thread = { state: State; continuation?: { token: string } };
type Target = { sender: string; handle?: string };

// A no-phone debug turn runs in its own session, so it can never collide with the rep's live conversation.
const DEBUG_ADDRESS = "debug:rep";
const TURN_FAILED = "Something broke on my end. Text me again in a minute.";
const DEBUG_WAIT_MS = 120_000;
// One principal for the one enrolled rep, and a separate one for no-send debug turns so test memory stays isolated.
const REP = { authenticator: "sendblue", principalType: "user", principalId: "rep", attributes: {} };
const DEBUG_REP = { authenticator: "sendblue", principalType: "user", principalId: "debug-rep", attributes: {} };
// Debug delivery shares the rep's memory without granting inbound webhook authority.
const DEBUG_SEND_REP = { authenticator: "debug-send", principalType: "user", principalId: "rep", attributes: {} };

let db: Promise<Pool> | undefined;
async function database() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return undefined;
  return db ??= import("pg").then(({ Pool }) => new Pool({ connectionString })).catch(error => {
    db = undefined;
    throw error;
  });
}

async function latestHandle() {
  const pool = await database();
  if (!pool) return;
  await ensureTables(pool);
  // Older rows predate received_at and share a timestamp.
  const inbound = await pool.query<{ message_handle: string }>(
    "SELECT message_handle FROM received_messages ORDER BY received_at DESC, ctid DESC LIMIT 1");
  return inbound.rows[0]?.message_handle;
}

function inboundMessage(admitted: Admitted): MessageContent {
  const { text } = admitted;
  if (admitted.kind === "reaction") {
    const quote = text.trim();
    const label = `Tapback: ${admitted.reaction}`;
    return quote && quote !== admitted.reaction ? `${label} on "${quote.slice(0, 160)}"` : label;
  }
  if (!admitted.mediaUrl) return text;
  const data = new URL(admitted.mediaUrl);
  const extension = /\.([^.\/]+)$/.exec(data.pathname)?.[1].toLowerCase();
  const mediaType = extension === "pdf" ? "application/pdf"
    : extension === "png" || extension === "gif" || extension === "webp" ? `image/${extension}` : "image/jpeg";
  return [
    { type: "text", text: text.trim() ? text : "Sent an attachment." },
    { type: "file", data, mediaType },
  ];
}

// Replies and signals go to the enrolled rep only, and only from the session at that rep's address.
function outbound({ state, continuation }: Thread) {
  const config = startupConfig();
  const rep = enrollment(process.env);
  if (!rep || continuation?.token !== rep.sender || !state.handle || state.quiet) return null;
  return { send: bindSender(config, rep, state.handle, []), signals: bindSignals(config, rep, state.handle) };
}

// One typing signal, not awaited by the turn. Fired when a turn, a model call or a tool call starts.
function typing(ctx: { channel: Thread; waitUntil(task: Promise<unknown>): void }) {
  const out = outbound(ctx.channel);
  if (out) ctx.waitUntil(out.signals.typing());
}

// What one turn did, as counts and names: each tool or connection call with its duration, and the model
// steps. Arguments, results and text are never read here.
function tally(view: SessionView, turnId: string) {
  const span = (at: { startedAt?: string; endedAt?: string }) =>
    at.startedAt && at.endedAt ? Date.parse(at.endedAt) - Date.parse(at.startedAt) : 0;
  return {
    tools: calls(view, { turnId }).filter(call => call.kind !== "control")
      .map(call => ({ name: call.name, ms: span(call), ok: call.outcome === "completed" })),
    steps: runs(view, { turnId }).length,
    ms: span(turn(view, turnId) ?? {}),
  };
}

// A failure's status code or class name. Never its message, which can quote provider text.
function reason(error: unknown) {
  if (!(error instanceof Error)) return "unknown";
  return /\((\d{3})\)$/.exec(error.message)?.[1] ?? error.name;
}

function failed(stage: string, why: string) {
  console.error(JSON.stringify({ event: "eve_turn_failed", stage, reason: why }));
}

function stringField(value: unknown, key: "text" | "preview" | "reaction") {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : undefined;
}

// One debug turn's redacted messages, requested tapbacks and tool tally.
async function trace(delivery: Delivery, signal: AbortSignal) {
  const redact = redactor();
  // Keep request order even if parallel tools settle out of order or only expose a preview on completion.
  const messages: (string | { callId: string })[] = [];
  let view = emptySessionView();
  let turnId: string | undefined;
  let error: string | undefined;
  try {
    for await (const event of delivery.stream({ signal })) {
      view = foldEvents(view, [event]);
      turnId ??= event.scope?.turnId;
      if (event.scope?.turnId && event.scope.turnId !== turnId) continue;
      if (event.type === "call.requested") {
        const { capability, callId } = event.data;
        if (capability.kind === "tool" && (capability.name === "send_message" || capability.name === "react")) {
          messages.push({ callId });
        }
      } else if (event.type === "content.completed") {
        const { kind, phase, value } = event.data;
        if (kind === "text" && phase === "reply" && typeof value === "string" && value.trim()) messages.push(value);
      } else if (event.type === "turn.settled" && event.data.outcome !== "completed") {
        // The error code only. Messages can quote provider text.
        error = `Turn ${event.data.outcome}${event.data.error ? ` (${event.data.error.code})` : ""}.`;
        if (event.data.outcome === "failed") messages.push(TURN_FAILED);
      }
    }
  } catch {
    error = "Reading the turn's events failed.";
  }
  if (signal.aborted) error = `No result after ${DEBUG_WAIT_MS / 1000} seconds. The turn may still be running.`;
  const { tools, steps } = turnId ? tally(view, turnId) : { tools: [], steps: 0 };
  const replies: string[] = [];
  const reactions: string[] = [];
  for (const message of messages) {
    if (typeof message === "string") {
      replies.push(redact(message));
      continue;
    }
    const tool = call(view, message.callId);
    if (!tool || tool.turnId !== turnId) continue;
    const { input, output } = tool;
    if (tool.name === "send_message") {
      const text = stringField(input, "text") ?? stringField(output, "preview");
      if (text) replies.push(redact(text));
    } else if (tool.name === "react") {
      const reaction = stringField(input, "reaction");
      if (reaction) reactions.push(reaction);
    }
  }
  return { replies, reactions, tools, steps, error };
}

export default defineChannel<State, { state: State }, Target>({
  state: { handle: "", bubbles: 0, quiet: false },
  context: state => ({ state }),
  // What the agent's react tool may read: the text to react to, and whether this is a no-phone test turn.
  metadata: state => ({ handle: state.handle, quiet: state.quiet }),
  audience: () => "private",
  async receive({ message, target, ...send }, { from }) {
    const rep = enrollment(process.env);
    if (!rep || target.sender !== rep.sender) throw new Error("Sendblue target is not the enrolled rep.");
    const handle = target.handle ?? await latestHandle();
    if (!handle?.trim() || handle.includes("\0")) throw new Error("No inbound message to reply under.");
    return from(rep.sender).send(message, { ...send, state: { handle, quiet: false } });
  },
  deliver(payload, channel) {
    if (payload.state?.handle) channel.state.handle = payload.state.handle;
    if (payload.state?.quiet != null) channel.state.quiet = payload.state.quiet;
  },
  routes: [
    POST(EVE_RECEIVE_PATH, async (request, { from, waitUntil }) => {
      const config = startupConfig();
      const admitted = await admit(request, { db: await database(), config, env: process.env });
      if (admitted instanceof Response) return admitted;
      const { rep, id, text } = admitted;
      const signals = bindSignals(config, rep, id);
      const sendToRep = bindSender(config, rep, id, []);
      waitUntil(signals.typing());

      // One continuing session per rep, addressed by the rep's number. "/new" retires it.
      const session = from(rep.sender);
      try {
        if (admitted.kind === "message" && !admitted.mediaUrl && text.trim().toLowerCase() === "/new") {
          await session.end({ reason: "Rep asked for a new conversation" }).catch(() => {});
          await sendToRep("Fresh start. What do you need?");
        } else {
          await session.send(inboundMessage(admitted), {
            auth: REP, idempotencyKey: `sendblue:${id}`, state: { handle: id, quiet: false },
          });
        }
      } catch (error) {
        failed("start", reason(error));
        await sendToRep("I couldn't start on that. Text me again.").catch(() => {});
      }
      return finish("accepted");
    }),

    // No-phone test path, service secret only: one turn answered with a trace. With send false it runs in a
    // separate debug session and nothing reaches Sendblue. With send true it runs in the rep's own session
    // and the reply threads under the rep's last text.
    POST(EVE_DEBUG_PATH, async (request, { from }) => {
      if (!authorized(request)) return new Response(null, { status: 404 });
      const parsed = turnBody.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: "Invalid turn" }, { status: 400 });
      const { text, reset, send = false } = parsed.data;
      const start = performance.now();
      const done = (result: Awaited<ReturnType<typeof trace>>) =>
        Response.json({ ...result, timings: { totalMs: Math.round(performance.now() - start) } },
          { headers: { "Cache-Control": "private, no-store" } });
      const stopped = (error: string) => done({ replies: [], reactions: [], tools: [], steps: 0, error });

      const config = startupConfig();
      const rep = enrollment(process.env);
      if (!rep) return stopped("Missing enrollment.");
      let handle: string | undefined;
      if (send) {
        // Inline iMessage replies need a real inbound message to thread under.
        if (config.mode !== "fixture" && !config.capabilities.send) return stopped("Sendblue disabled.");
        handle = await latestHandle().catch(() => undefined);
        if (!handle) return stopped("No inbound message to reply under.");
      }
      const session = from(send ? rep.sender : DEBUG_ADDRESS);
      // Same effect as the rep texting "/new". Fails when there is no session yet, which is fine.
      if (reset) await session.end({ reason: "Debug turn asked for a new conversation" }).catch(() => {});
      let delivery: Delivery;
      try {
        delivery = await session.send(text, { auth: send ? DEBUG_SEND_REP : DEBUG_REP, state: { quiet: !send, ...(handle && { handle }) } });
      } catch {
        return stopped("The turn could not start.");
      }
      // Sessions run on a queue and a workflow, so wait for this turn's events instead of a return value.
      return done(await trace(delivery, AbortSignal.timeout(DEBUG_WAIT_MS)));
    }),
  ],
  events: {
    "turn.started"(_event, ctx) {
      ctx.channel.state.bubbles = 0;
      typing(ctx);
    },
    "model.started": (_event, ctx) => typing(ctx),
    "call.started": (_event, ctx) => typing(ctx),
    async "content.completed"(event, ctx) {
      const { kind, phase, value } = event.data;
      if (kind !== "text" || phase !== "reply" || typeof value !== "string") return;
      const out = outbound(ctx.channel);
      const { state } = ctx.channel;
      if (!out || !value.trim()) return;
      try {
        await out.send(value);
        state.bubbles++;
      } catch (error) {
        failed("sendblue", reason(error));
      }
    },
    // One line per turn says whether it finished and what reached the phone, in counts and names only.
    async "turn.settled"(event, ctx) {
      const { turnId, outcome, error } = event.data;
      const { state } = ctx.channel;
      const { tools, steps, ms } = tally(ctx.view, turnId);
      if (outcome === "failed") {
        failed("turn", [error?.name, error?.code].filter(Boolean).join(":") || "unknown");
        await outbound(ctx.channel)?.send(TURN_FAILED)
          .then(() => { state.bubbles++; }, cause => failed("sendblue", reason(cause)));
      }
      console.log(JSON.stringify({
        event: "eve_turn", outcome, bubbles: state.bubbles, tools: tools.map(tool => tool.name), steps, ms,
        ...(state.quiet && { quiet: true }),
      }));
    },
  },
});
