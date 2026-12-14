import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseEnv } from "node:util";
import { resolveConfig, startupConfig } from "../lib/policy/config.ts";

const example = parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8"));
const live = {
  APP_MODE: "live-approved",
  APP_ORIGIN: "https://review.example.invalid",
  DATABASE_URL: "postgres://127.0.0.1/synthetic",
  APP_ENCRYPTION_KEY: "a".repeat(64),
  REVIEW_SIGNING_SECRET: "b".repeat(64),
  SESSION_SECRET: "c".repeat(64),
  SERVICE_SECRET: "d".repeat(64),
  GOOGLE_CLIENT_ID: "synthetic-id",
  GOOGLE_CLIENT_SECRET: "synthetic-google",
  SENDBLUE_API_KEY: "synthetic-key",
  SENDBLUE_API_SECRET: "synthetic-sendblue",
  SENDBLUE_WEBHOOK_SECRET: "synthetic-webhook",
  CLOSE_API_KEY: "synthetic-close",
  ZOOMINFO_GRANT_REF: "synthetic-ref",
  EXA_API_KEY: "synthetic-exa",
  AI_MODEL: "synthetic-model",
  AI_GATEWAY_API_KEY: "synthetic-gateway",
};
const enabled = {
  ...live,
  ENABLE_CLOSE_READ: "true",
  ENABLE_ZOOMINFO_READ: "true",
  ENABLE_EXA_SEARCH: "true",
  ENABLE_CLOSE_WRITE: "true",
  ENABLE_REVIEW: "true",
  ENABLE_SENDBLUE_RECEIVE: "true",
  ENABLE_SENDBLUE_SEND: "true",
  ENABLE_MODEL: "true",
  ENABLE_SCHEDULES: "true",
  ENABLE_ZOOMINFO_SPEND: "true",
  ZOOMINFO_DATA_LIMIT: "3",
  ZOOMINFO_WORKFLOW_LIMIT: "5",
};
const runtimeKeys = ["BRAIN", "AI_REASONING", "REP_PHONE", "SENDBLUE_LINE", "CLOSE_SMART_VIEW_ID"];
const none = {
  closeRead: false, zoomInfoRead: false, exaSearch: false, review: false, closeWrite: false,
  receive: false, send: false, model: false, schedules: false,
};
const zero = { data: 0, workflow: 0 };

test("empty environment and placeholder example are offline, even with live flags in fixture", () => {
  const defaults = resolveConfig({});
  assert.equal(defaults.mode, "fixture");
  assert.deepEqual(defaults.capabilities, none);
  assert.deepEqual(defaults.allowances, zero);
  assert.deepEqual(Object.keys(example).sort(), [...Object.keys(enabled), ...runtimeKeys].sort());
  assert.deepEqual(resolveConfig(example), defaults);
  assert.deepEqual(resolveConfig({ ...enabled, APP_MODE: "fixture", APP_ORIGIN: undefined }), defaults);
});

test("live-read allows explicitly enabled reads only and never returns secrets", () => {
  const read = { ...enabled, APP_MODE: "live-read" };
  assert.deepEqual(resolveConfig(read), {
    mode: "live-read", origin: live.APP_ORIGIN, allowances: zero,
    capabilities: { ...none, closeRead: true, zoomInfoRead: true, exaSearch: true },
  });
  for (const CLOSE_API_KEY of [undefined, "  "]) {
    const missing = resolveConfig({ ...read, CLOSE_API_KEY });
    assert.equal(missing.mode, "live-read");
    assert.deepEqual(missing.capabilities, { ...none, zoomInfoRead: true, exaSearch: true });
  }
  assert.deepEqual(resolveConfig({ ...read, ENABLE_ZOOMINFO_READ: "false", ENABLE_EXA_SEARCH: "false" }).capabilities,
    { ...none, closeRead: true });
});

test("live-read needs only base settings and each reader's own inputs", () => {
  const base = {
    APP_MODE: "live-read",
    APP_ORIGIN: live.APP_ORIGIN,
    DATABASE_URL: live.DATABASE_URL,
    APP_ENCRYPTION_KEY: live.APP_ENCRYPTION_KEY,
    SERVICE_SECRET: live.SERVICE_SECRET,
  };
  const close = { ENABLE_CLOSE_READ: "true", CLOSE_API_KEY: live.CLOSE_API_KEY };
  const zoom = { ENABLE_ZOOMINFO_READ: "true", ZOOMINFO_GRANT_REF: live.ZOOMINFO_GRANT_REF };
  assert.deepEqual(resolveConfig({ ...base, ...close }).capabilities, { ...none, closeRead: true });
  assert.deepEqual(resolveConfig({ ...base, ...zoom }).capabilities, { ...none, zoomInfoRead: true });
  assert.deepEqual(resolveConfig({ ...base, ...close, ...zoom }).capabilities,
    { ...none, closeRead: true, zoomInfoRead: true });
});

for (const APP_MODE of ["live-read", "live-approved"]) {
  test(`${APP_MODE} keeps review off and gates Close writes to live-approved`, () => {
    const approved = APP_MODE === "live-approved";
    for (const credentials of [
      {},
      { GOOGLE_CLIENT_ID: undefined },
      { GOOGLE_CLIENT_SECRET: undefined },
      { GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined },
    ]) {
      for (const ENABLE_REVIEW of ["true", "false"]) {
        for (const ENABLE_CLOSE_WRITE of ["true", "false"]) {
          const config = resolveConfig({ ...enabled, APP_MODE, ...credentials, ENABLE_REVIEW, ENABLE_CLOSE_WRITE });
          assert.equal(config.mode, APP_MODE);
          assert.deepEqual(config.capabilities, {
            ...none, closeRead: true, zoomInfoRead: true, exaSearch: true,
            closeWrite: approved && ENABLE_CLOSE_WRITE === "true",
            receive: approved, send: approved, model: approved, schedules: approved,
          });
        }
      }
    }
  });
}

test("live-approved needs both owner flags and the corresponding inputs", () => {
  assert.deepEqual(resolveConfig(live).capabilities, none);
  assert.deepEqual(resolveConfig(live).allowances, zero);
  const all = resolveConfig(enabled);
  assert.deepEqual(all.allowances, { data: 3, workflow: 5 });
  for (const field of ["DATABASE_URL", "APP_ORIGIN", "APP_ENCRYPTION_KEY", "SERVICE_SECRET"]) {
    const missing = resolveConfig({ ...enabled, [field]: undefined });
    assert.equal(missing.mode, "live-approved");
    assert.deepEqual(missing.capabilities, none);
    assert.deepEqual(missing.allowances, zero);
  }
  for (const [capability, fields] of Object.entries({
    closeRead: ["ENABLE_CLOSE_READ", "CLOSE_API_KEY"],
    zoomInfoRead: ["ENABLE_ZOOMINFO_READ", "ZOOMINFO_GRANT_REF"],
    exaSearch: ["ENABLE_EXA_SEARCH", "EXA_API_KEY"],
    closeWrite: ["ENABLE_CLOSE_WRITE", "ENABLE_CLOSE_READ", "CLOSE_API_KEY"],
    model: ["ENABLE_MODEL", "AI_MODEL", "AI_GATEWAY_API_KEY"],
    schedules: ["ENABLE_SCHEDULES"],
  })) {
    for (const field of fields) {
      assert.equal(resolveConfig({ ...enabled, [field]: undefined }).capabilities[capability], false, field);
    }
  }
  for (const field of ["ENABLE_ZOOMINFO_SPEND", "ENABLE_ZOOMINFO_READ", "ZOOMINFO_GRANT_REF"]) {
    assert.deepEqual(resolveConfig({ ...enabled, [field]: undefined }).allowances, zero);
  }
});

test("Sendblue sending needs enabled receive, a webhook secret and both API credentials", () => {
  const { SENDBLUE_API_KEY, SENDBLUE_API_SECRET, ...receiveOnly } = enabled;
  assert.equal(resolveConfig(enabled).capabilities.send, true);
  for (const field of ["ENABLE_SENDBLUE_RECEIVE", "SENDBLUE_WEBHOOK_SECRET"]) {
    const { receive, send } = resolveConfig({ ...enabled, [field]: undefined }).capabilities;
    assert.equal(receive, false, field);
    assert.equal(send, false, field);
  }
  for (const overrides of [
    {},
    { SENDBLUE_API_KEY },
    { SENDBLUE_API_SECRET },
    { SENDBLUE_API_KEY, SENDBLUE_API_SECRET, ENABLE_SENDBLUE_SEND: undefined },
    // Provider-style suffixes must not act as credential aliases.
    { ["SENDBLUE_API_KEY" + "_ID"]: SENDBLUE_API_KEY, ["SENDBLUE_API_SECRET" + "_KEY"]: SENDBLUE_API_SECRET },
  ]) {
    const { receive, send } = resolveConfig({ ...receiveOnly, ...overrides }).capabilities;
    assert.equal(receive, true);
    assert.equal(send, false);
  }
});

test("reject malformed or unsafe settings without exposing values", () => {
  for (const overrides of [
    { APP_MODE: "unknown" }, { APP_MODE: "" }, { ENABLE_MODEL: "yes" },
    { ZOOMINFO_DATA_LIMIT: "-1" }, { ZOOMINFO_WORKFLOW_LIMIT: "1.5" },
    { ZOOMINFO_DATA_LIMIT: "9007199254740992" }, { SERVICE_SECRET: "invalid" },
    { SESSION_SECRET: live.SERVICE_SECRET }, { APP_ORIGIN: "http://localhost" },
    { APP_ORIGIN: "https://example.invalid/path" }, { DATABASE_URL: "not-postgres" },
    { APP_MODE: "fixture" },
  ]) {
    assert.throws(() => resolveConfig({ ...enabled, ...overrides }), /^(Error: )(Invalid (startup setting: )?[A-Z_]+|Startup keys must be distinct)$/);
  }
  for (const DATABASE_URL of ["postgres://example.invalid/db", "postgres://localhost/db?host=example.invalid"]) {
    assert.throws(() => resolveConfig({ DATABASE_URL }), /Invalid DATABASE_URL/);
  }
});

test("one immutable startup decision across separately loaded server chunks", async () => {
  const config = startupConfig();
  const chunk = await import("../lib/policy/config.ts?app-router");
  assert.notEqual(chunk.startupConfig, startupConfig);
  assert.equal(chunk.startupConfig(), config);
  assert.equal(startupConfig(), config);
  for (const value of [config, config.capabilities, config.allowances]) assert.ok(Object.isFrozen(value));
});
