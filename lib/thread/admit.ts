import { timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Pool } from "pg";
import type { Config } from "../providers/providers";
import { enrollment, phone, type Enrollment } from "./enrollment";

type Env = Record<string, string | undefined>;
export type Gate = { db: Pool | undefined; config: Config; env: Env };
export type Admitted = { rep: Enrollment; id: string; text: string; db: Pool } & (
  | { kind: "message"; mediaUrl?: string }
  | { kind: "reaction"; reaction: string }
);

// The Eve agent runs as its own service behind /eve/v1/*, so the public webhook forwards to this route.
export const EVE_RECEIVE_PATH = "/eve/v1/sendblue/receive";
// Service-secret route on the same channel: one turn in the rep's session, with a trace of its tool calls.
export const EVE_DEBUG_PATH = "/eve/v1/sendblue/debug";

const initialized = new WeakMap<Pool, Promise<void>>();
export function ensureTables(db: Pool) {
  let ready = initialized.get(db);
  if (!ready) {
    ready = db.query(`
      SELECT pg_advisory_xact_lock(hashtext('sendblue_init'));
      CREATE TABLE IF NOT EXISTS received_messages (message_handle text PRIMARY KEY);
      ALTER TABLE received_messages ADD COLUMN IF NOT EXISTS received_at timestamptz DEFAULT statement_timestamp();
      CREATE TABLE IF NOT EXISTS thread_states (
        sender text NOT NULL, line text NOT NULL, smart_view_id text NOT NULL,
        state jsonb NOT NULL, PRIMARY KEY (sender, line, smart_view_id)
      );
    `).then(() => {}).catch(error => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, ready);
  }
  return ready;
}

export function finish(reason: string, status = 200) {
  console.info(JSON.stringify({ webhook: "sendblue", accepted: reason === "accepted", reason }));
  return new Response(null, { status });
}

function validSecret(request: Request, env: Env) {
  const secret = env.SENDBLUE_WEBHOOK_SECRET?.trim();
  const header = Buffer.from(request.headers.get("sb-signing-secret") ?? "");
  if (secret && header.length === Buffer.byteLength(secret) && timingSafeEqual(header, Buffer.from(secret))) return true;
  // Lengths and header names only, never values.
  console.info(JSON.stringify({ webhook: "sendblue", diag: "secret", configured: Boolean(secret),
    secretLength: secret?.length ?? 0, headerLength: header.length,
    headerNames: [...request.headers.keys()].filter(k => !/^(x-vercel|x-forwarded|x-real|forwarded|cookie|authorization)/.test(k)) }));
  return false;
}

// URL normalizes alternate IP spellings. Eve checks resolved addresses again at download time.
const privateHosts = new BlockList();
privateHosts.addSubnet("0.0.0.0", 8);
privateHosts.addSubnet("10.0.0.0", 8);
privateHosts.addSubnet("100.64.0.0", 10);
privateHosts.addSubnet("127.0.0.0", 8);
privateHosts.addSubnet("169.254.0.0", 16);
privateHosts.addSubnet("172.16.0.0", 12);
privateHosts.addSubnet("192.168.0.0", 16);
privateHosts.addSubnet("::", 96, "ipv6");
privateHosts.addSubnet("fc00::", 7, "ipv6");
privateHosts.addSubnet("fe80::", 10, "ipv6");

function attachment(value: unknown) {
  if (typeof value !== "string" || value.includes("\0")) return;
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password) return;
  const host = url.hostname.replace(/^\[|\]$|\.$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return;
  const family = isIP(host);
  if (family && privateHosts.check(host, family === 6 ? "ipv6" : "ipv4")) return;
  return url.href;
}

// One verified, first-seen event from the enrolled rep on the enrolled line.
export async function admit(request: Request, { db, config, env }: Gate): Promise<Admitted | Response> {
  if (!validSecret(request, env)) return finish("invalid_secret");
  if (config.mode !== "fixture" && !config.capabilities.receive) return finish("disabled");
  const rep = enrollment(env);
  if (!rep || !db) return finish("not_configured");

  const event = await request.json().catch(() => null);
  const isReaction = event?.is_reaction === true;
  if (event?.is_outbound !== false || event.service !== "iMessage" ||
      event.status !== "RECEIVED" || event.group_id ||
      event.opted_out || event.was_downgraded ||
      (!isReaction && (event.is_reaction || (event.message_type != null && event.message_type !== "message"))))
    return finish("not_direct_imessage");
  const { message_handle: id, content } = event;
  const text = typeof content === "string" ? content : "";
  if (typeof id !== "string" || !id.trim() || id.includes("\0") || text.includes("\0")) return finish("invalid_message");
  if (phone(event.from_number) !== rep.sender ||
      (event.number != null && phone(event.number) !== rep.sender)) return finish("wrong_sender");
  if (phone(event.to_number) !== rep.line ||
      (event.sendblue_number != null && phone(event.sendblue_number) !== rep.line)) return finish("wrong_line");

  const mediaUrl = isReaction ? undefined : attachment(event.media_url);
  if (!isReaction && !text.trim() && !mediaUrl) return finish("invalid_message");
  try {
    await ensureTables(db);
    const claim = await db.query(
      "INSERT INTO received_messages (message_handle) VALUES ($1) ON CONFLICT DO NOTHING", [id],
    );
    if (!claim.rowCount) return finish("duplicate");
  } catch {
    return finish("database_error", 503);
  }
  if (isReaction) {
    console.info(JSON.stringify({ webhook: "sendblue", diag: "reaction", keys: Object.keys(event).sort() }));
    const value = event.reaction ?? event.reaction_type ?? content;
    const reaction = typeof value === "string" && !value.includes("\0") && value.trim() || "reaction";
    return { rep, id, text, db, kind: "reaction", reaction };
  }
  return { rep, id, text, db, kind: "message", ...(mediaUrl && { mediaUrl }) };
}

// BRAIN=eve: pass the signed webhook to the Eve channel, which runs admit() itself. 503 asks Sendblue to retry.
export async function handOff(request: Request, { config, env }: Pick<Gate, "config" | "env">) {
  if (!validSecret(request, env)) return finish("invalid_secret");
  if (!config.origin) return finish("not_configured");
  try {
    const response = await fetch(new URL(EVE_RECEIVE_PATH, config.origin), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", "sb-signing-secret": request.headers.get("sb-signing-secret") ?? "" },
      body: await request.text(),
    });
    console.info(JSON.stringify({ webhook: "sendblue", handOff: "eve", status: response.status }));
    return new Response(null, { status: response.ok ? 200 : 503 });
  } catch {
    return finish("hand_off_failed", 503);
  }
}
