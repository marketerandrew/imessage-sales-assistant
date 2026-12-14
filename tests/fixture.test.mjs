import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { Socket } from "node:net";
import test from "node:test";
import { resolveConfig } from "../lib/policy/config.ts";
import { runFixture } from "../lib/providers/fixture.ts";

const config = resolveConfig({});
const message = { threadId: "thread-canary", text: "body-canary" };

test("neither live mode can resolve fixture providers", async () => {
  for (const APP_MODE of ["live-read", "live-approved"]) {
    let entered = false;
    await assert.rejects(runFixture(resolveConfig({ APP_MODE }), async () => {
      entered = true;
    }), /Fixture providers unavailable/);
    assert.equal(entered, false);
  }
});

test("fixture guard survives mock restoration and is shared across chunks", async t => {
  const chunk = await import("../lib/providers/fixture.ts?runner");
  assert.notEqual(chunk.runFixture, runFixture);
  t.mock.method(console, "info", () => {});
  const deny = () => { throw new Error("Unexpected transport call"); };
  t.mock.method(globalThis, "fetch", deny);
  t.mock.method(Socket.prototype, "connect", deny);
  await chunk.runFixture(config, async () => {});
  t.mock.reset();

  // Put fresh safety nets under the second run, never a real transport.
  t.mock.method(console, "info", () => {});
  const fetchSpy = t.mock.method(globalThis, "fetch", deny);
  const socketSpy = t.mock.method(Socket.prototype, "connect", deny);
  const second = await chunk.runFixture(config, async () => {
    await assert.rejects(fetch("https://example.invalid/"), /Fixture egress denied/);
    assert.throws(() => get("http://example.invalid/"), /Fixture egress denied/);
  });
  assert.equal(fetchSpy.mock.callCount(), 0);
  assert.equal(socketSpy.mock.callCount(), 0);
  assert.equal(second.status, "ok");
  const guardedFetch = globalThis.fetch;
  const guardedConnect = Socket.prototype.connect;
  await runFixture(config, async () => {});
  assert.equal(globalThis.fetch, guardedFetch);
  assert.equal(Socket.prototype.connect, guardedConnect);
});

test("fixture process captures calls, not payloads in telemetry, and blocks external I/O", async t => {
  const logs = t.mock.method(console, "info", () => {});
  const otherLogs = ["log", "warn", "error", "debug"].map(level => t.mock.method(console, level, () => {}));
  const originalFetch = globalThis.fetch;
  const connect = Socket.prototype.connect;
  // Independent safety net below the guard. Even a regression cannot issue a probe.
  let allowLocal = false;
  const transport = t.mock.method(globalThis, "fetch", (request, init) => {
    if (!allowLocal || new URL(request.url).hostname !== "127.0.0.1") throw new Error("Unexpected fetch");
    return originalFetch(request, init);
  });
  const sockets = t.mock.method(Socket.prototype, "connect", function (...args) {
    if (!allowLocal || args[0][0]?.host !== "127.0.0.1") throw new Error("Unexpected socket");
    return connect.apply(this, args);
  });

  const operation = async ({ messaging }) => messaging.send(message);
  const first = await runFixture(config, operation);
  const second = await runFixture(config, operation);
  assert.deepEqual(first.calls, [message]);
  assert.deepEqual(second.calls, first.calls);
  assert.notEqual(first.runId, second.runId);

  const external = "https://127.0.0.1.example.invalid/path-canary";
  const blocked = await runFixture(config, async () => {
    await fetch(external, {
      method: "POST", headers: { "x-canary": "header-canary" }, body: message.text,
    });
  });
  const failed = await runFixture(config, async () => {
    throw new Error("header-canary body-canary", { cause: message });
  });
  assert.throws(() => get("http://example.invalid/"), /Fixture egress denied/);
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(sockets.mock.callCount(), 0);
  assert.equal(logs.mock.callCount(), 4);
  for (const log of otherLogs) assert.equal(log.mock.callCount(), 0);
  for (const [i, run] of [first, second, blocked, failed].entries()) {
    const status = i < 2 ? "ok" : "error";
    assert.equal(run.status, status);
    assert.match(run.runId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const args = logs.mock.calls[i].arguments;
    const { durationMs } = args[0];
    assert.ok(Number.isFinite(durationMs) && durationMs >= 0);
    assert.deepEqual(args, [{ runId: run.runId, status, count: i < 2 ? 1 : 0, durationMs }]);
    assert.doesNotMatch(JSON.stringify(args), /canary|headers|body/i);
  }

  allowLocal = true;
  const server = createServer((req, res) => {
    if (req.url === "/redirect") res.writeHead(302, { location: external });
    res.end("local");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server[Symbol.asyncDispose]());
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await (await fetch(origin)).text(), "local");
  await assert.rejects(fetch(`${origin}/redirect`), /fetch failed/);
  assert.equal(transport.mock.calls.at(-1).arguments[1].redirect, "error");
});
