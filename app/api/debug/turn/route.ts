import { Pool } from "pg";
import { z } from "zod";
import { EVE_DEBUG_PATH } from "../../../../lib/thread/admit";
import { EMPTY_STATE, type ThreadState } from "../../../../lib/contracts";
import { runTurn } from "../../../../lib/demos";
import { startupConfig } from "../../../../lib/policy/config";
import { getProviders, ProviderFailure } from "../../../../lib/providers/providers";
import { bindSender } from "../../../../lib/providers/sendblue";
import { enrollment } from "../../../../lib/thread/enrollment";
import { authorized, json, redactor, turnBody } from "../shared";
import { lastTrace } from "../../../../lib/brain/cards";
import { TURN_FAILED } from "../../../../lib/thread/receive";

let pool: Pool | undefined;

// What the Eve channel's debug route answers. Tool calls are names and timings only.
const eveTrace = z.object({
  replies: z.array(z.string()),
  reactions: z.array(z.string()).default([]),
  tools: z.array(z.object({ name: z.string(), ms: z.number(), ok: z.boolean() })),
  steps: z.number(),
  timings: z.object({ totalMs: z.number() }),
  error: z.string().optional(),
});

// BRAIN=eve: run the turn in debug:rep (send false) or the rep's live session (send true). The agent is its own
// service, so this is an internal call that waits for the turn, up to the channel's 120 seconds.
async function eveTurn(request: Request, turn: z.infer<typeof turnBody>) {
  const start = performance.now();
  try {
    const { origin } = startupConfig();
    if (!origin) throw new Error("Missing origin");
    const response = await fetch(new URL(EVE_DEBUG_PATH, origin), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(130_000),
      headers: { "Content-Type": "application/json", "x-service-secret": request.headers.get("x-service-secret") ?? "" },
      body: JSON.stringify(turn),
    });
    const trace = eveTrace.parse(await response.json());
    return json(trace, trace.error ? 502 : 200);
  } catch {
    console.error(JSON.stringify({ event: "debug_turn_failure", stage: "Eve agent" }));
    return json({ replies: [], reactions: [], tools: [], steps: 0, timings: { totalMs: Math.round(performance.now() - start) },
      error: "The Eve agent did not answer." }, 502);
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 404 });
  const parsed = turnBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid turn" }, 400);
  if (process.env.BRAIN?.trim() === "eve") return eveTurn(request, parsed.data);
  const { text, send, reset } = parsed.data;
  const start = performance.now();
  const timings: Record<string, number> = {};
  let state: ThreadState | undefined;
  let replies: string[] = [];
  let error: string | undefined;
  let stage = "configuration";
  let sent = 0;
  try {
    const config = startupConfig();
    const rep = enrollment(process.env);
    const connectionString = process.env.DATABASE_URL?.trim();
    if (!rep || !connectionString) throw new Error("Missing enrollment or database");
    const db = pool ??= new Pool({ connectionString });
    const key = [rep.sender, rep.line, rep.view];
    stage = "thread load";
    // Same table and key as receive(), even when debug is the first turn.
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('sendblue_init'));
      CREATE TABLE IF NOT EXISTS thread_states (
        sender text NOT NULL, line text NOT NULL, smart_view_id text NOT NULL,
        state jsonb NOT NULL, PRIMARY KEY (sender, line, smart_view_id)
      );`);
    const where = "WHERE sender=$1 AND line=$2 AND smart_view_id=$3";
    if (reset) await db.query(`DELETE FROM thread_states ${where}`, key);
    const current = await db.query<{ state: ThreadState }>(`SELECT state FROM thread_states ${where}`, key);
    state = current.rows[0]?.state ?? structuredClone(EMPTY_STATE);
    const turnStart = performance.now();
    timings.loadMs = Math.round(turnStart - start);
    stage = "turn";
    try {
      const reply = await runTurn({ text, state: structuredClone(state), providers: getProviders(config) });
      replies = reply.texts;
      stage = "thread save";
      await db.query(`INSERT INTO thread_states (sender, line, smart_view_id, state) VALUES ($1,$2,$3,$4)
        ON CONFLICT (sender, line, smart_view_id) DO UPDATE SET state = EXCLUDED.state`, [...key, reply.state]);
      state = reply.state;
    } catch (e) {
      if (!(e instanceof ProviderFailure)) throw e;
      error = e.message;
      replies = [error];
    }
    const sendStart = performance.now();
    timings.turnAndSaveMs = Math.round(sendStart - turnStart);
    if (send) {
      stage = "Sendblue delivery";
      if (!config.capabilities.send) throw new Error("Sendblue disabled");
      // bindSender requires an actual inbound handle for inline iMessage replies.
      stage = "Sendblue inbound handle lookup";
      const inbound = await db.query<{ message_handle: string }>(
        "SELECT message_handle FROM received_messages ORDER BY ctid DESC LIMIT 1",
      );
      const handle = inbound.rows[0]?.message_handle;
      if (!handle) throw new Error("No inbound message");
      stage = "Sendblue delivery";
      const sendToRep = bindSender(config, rep, handle, []);
      for (const message of replies) {
        await sendToRep(message);
        sent++;
      }
      timings.sendMs = Math.round(performance.now() - sendStart);
    }
  } catch {
    console.error(JSON.stringify({ event: "debug_turn_failure", stage, sent }));
    error = `${stage} failed.`;
    if (!replies.length) replies = [TURN_FAILED];
  }
  timings.totalMs = Math.round(performance.now() - start);
  // The stored cards contain full Close records. Return only the diagnostic state.
  return json({ trace: lastTrace, replies: replies.map(redactor()), state: state ? {
    mode: state.mode, lastCards: state.lastCards.length, active: !!state.active, demo: state.demo?.turns.length ?? null,
  } : null, timings, error, ...(send ? { sent } : {}) }, error ? 502 : 200);
}
