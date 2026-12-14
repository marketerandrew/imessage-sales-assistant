import { z } from "zod";

const flag = z.enum(["true", "false"]).default("false").transform(value => value === "true");
const limit = z.string().regex(/^(0|[1-9]\d*)$/).default("0").transform(Number).refine(Number.isSafeInteger);
const optional = z.string().trim().optional();
const key = z.string().regex(/^[0-9a-f]{64}$/).or(z.literal("")).optional();
const settings = z.object({
  APP_MODE: z.enum(["fixture", "live-read", "live-approved"]).default("fixture"),
  APP_ORIGIN: optional,
  DATABASE_URL: optional,
  APP_ENCRYPTION_KEY: key,
  REVIEW_SIGNING_SECRET: key,
  SESSION_SECRET: key,
  SERVICE_SECRET: key,
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  SENDBLUE_API_KEY: optional,
  SENDBLUE_API_SECRET: optional,
  SENDBLUE_WEBHOOK_SECRET: optional,
  CLOSE_API_KEY: optional,
  ZOOMINFO_GRANT_REF: optional,
  EXA_API_KEY: optional,
  AI_MODEL: optional,
  AI_GATEWAY_API_KEY: optional,
  ENABLE_CLOSE_READ: flag,
  ENABLE_ZOOMINFO_READ: flag,
  ENABLE_EXA_SEARCH: flag,
  ENABLE_CLOSE_WRITE: flag,
  ENABLE_REVIEW: flag,
  ENABLE_SENDBLUE_RECEIVE: flag,
  ENABLE_SENDBLUE_SEND: flag,
  ENABLE_MODEL: flag,
  ENABLE_SCHEDULES: flag,
  ENABLE_ZOOMINFO_SPEND: flag,
  ZOOMINFO_DATA_LIMIT: limit,
  ZOOMINFO_WORKFLOW_LIMIT: limit,
});

function loopback(host: string) {
  return ["127.0.0.1", "[::1]", "localhost"].includes(host);
}

// Return only policy, never credentials or raw validation errors. These gates
// are ceilings, not a replacement for enrollment, approvals or reservations.
export function resolveConfig(env: Record<string, string | undefined>) {
  const result = settings.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid startup setting: ${String(result.error.issues[0].path[0])}`);
  }
  const s = result.data;
  const mode = s.APP_MODE;
  const fixture = mode === "fixture";
  const origin = s.APP_ORIGIN || (fixture ? "http://127.0.0.1:3000" : undefined);
  if (origin) {
    const url = URL.parse(origin);
    if (!url || url.origin !== origin) throw new Error("Invalid APP_ORIGIN");
    const localHttp = fixture && url.protocol === "http:";
    if ((!localHttp && url.protocol !== "https:") || (fixture && !loopback(url.hostname))) {
      throw new Error("Invalid APP_ORIGIN");
    }
  }
  if (s.DATABASE_URL) {
    const db = URL.parse(s.DATABASE_URL);
    if (!db?.hostname || !["postgres:", "postgresql:"].includes(db.protocol)) {
      throw new Error("Invalid DATABASE_URL");
    }
    if (fixture && (!loopback(db.hostname) || db.search || db.hash)) {
      throw new Error("Invalid DATABASE_URL");
    }
  }
  const keys = [s.APP_ENCRYPTION_KEY, s.REVIEW_SIGNING_SECRET, s.SESSION_SECRET, s.SERVICE_SECRET].filter(Boolean);
  if (new Set(keys).size !== keys.length) throw new Error("Startup keys must be distinct");

  const live = !fixture && Boolean(origin && s.DATABASE_URL && s.APP_ENCRYPTION_KEY && s.SERVICE_SECRET);
  const approved = live && mode === "live-approved";
  const closeRead = live && s.ENABLE_CLOSE_READ && Boolean(s.CLOSE_API_KEY);
  const zoomInfoRead = live && s.ENABLE_ZOOMINFO_READ && Boolean(s.ZOOMINFO_GRANT_REF);
  const receive = approved && s.ENABLE_SENDBLUE_RECEIVE && Boolean(s.SENDBLUE_WEBHOOK_SECRET);
  const spend = approved && zoomInfoRead && s.ENABLE_ZOOMINFO_SPEND;

  return Object.freeze({
    mode,
    origin,
    capabilities: Object.freeze({
      closeRead,
      zoomInfoRead,
      exaSearch: live && s.ENABLE_EXA_SEARCH && Boolean(s.EXA_API_KEY),
      review: false,
      closeWrite: approved && closeRead && s.ENABLE_CLOSE_WRITE,
      receive,
      send: receive && s.ENABLE_SENDBLUE_SEND && Boolean(s.SENDBLUE_API_KEY && s.SENDBLUE_API_SECRET),
      model: approved && s.ENABLE_MODEL && Boolean(s.AI_MODEL && s.AI_GATEWAY_API_KEY),
      schedules: approved && s.ENABLE_SCHEDULES,
    }),
    allowances: Object.freeze({
      data: spend ? s.ZOOMINFO_DATA_LIMIT : 0,
      workflow: spend ? s.ZOOMINFO_WORKFLOW_LIMIT : 0,
    }),
  });
}

// Separately bundled server chunks share a global, but Next and Eve do not.
const snapshot = Symbol.for("territory-agent.startupConfig");
const runtime = globalThis as typeof globalThis & {
  [snapshot]?: ReturnType<typeof resolveConfig>;
};

export function startupConfig() {
  return runtime[snapshot] ??= resolveConfig(process.env);
}
