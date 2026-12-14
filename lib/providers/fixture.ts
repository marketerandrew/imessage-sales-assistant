/// <reference types="node" />
import { Socket } from "node:net";
import type { resolveConfig } from "../policy/config";

type Message = Readonly<{ threadId: string; text: string }>;
export type Messaging = { send(message: Message): Promise<void> };

function requireLoopback(host: unknown) {
  if (host !== "127.0.0.1" && host !== "::1") {
    throw new Error("Fixture egress denied");
  }
}

// Use a dedicated local runner process. Keep the guard for its lifetime so
// deferred work cannot outlive it. Each runtime needs its own boundary.
const guardKey = Symbol.for("territory-agent.fixtureNetwork");
const runtime = globalThis as typeof globalThis & {
  [guardKey]?: { fetch?: typeof fetch; connect?: typeof Socket.prototype.connect };
};

function guardFixtureNetwork() {
  // Chunks share wrapper identities. Mock teardown can replace either one.
  const guards = runtime[guardKey] ??= {};
  if (globalThis.fetch !== guards.fetch) {
    guards.fetch = globalThis.fetch = guardedFetch(globalThis.fetch);
  }
  if (Socket.prototype.connect !== guards.connect) {
    guards.connect = Socket.prototype.connect = guardedConnect(Socket.prototype.connect);
  }
}

function guardedFetch(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requireLoopback(url.hostname === "[::1]" ? "::1" : url.hostname);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Fixture egress denied");
    }
    return fetch(request, { redirect: "error" });
  };
}

function guardedConnect(target: typeof Socket.prototype.connect) {
  // Cover Node HTTP/TLS clients and previously captured fetch references
  // before DNS or TCP. Node also passes an already normalized argument list.
  return new Proxy(target, {
    apply(connect, socket, args) {
      const [options, host] = Array.isArray(args[0]) ? args[0] : args;
      if (typeof options === "number") {
        requireLoopback(host);
      } else {
        if (!options || options.path || !options.port) throw new Error("Fixture egress denied");
        requireLoopback(options.host);
      }
      return Reflect.apply(connect, socket, args);
    },
  });
}

export async function runFixture(
  config: ReturnType<typeof resolveConfig>,
  operation: (providers: { messaging: Messaging }) => Promise<void>,
) {
  if (config.mode !== "fixture") throw new Error("Fixture providers unavailable");
  guardFixtureNetwork();
  const runId = crypto.randomUUID();
  const start = performance.now();
  const calls: Message[] = [];
  const messaging: Messaging = {
    async send({ threadId, text }) {
      if (typeof threadId !== "string" || !threadId || typeof text !== "string" || !text) {
        throw new Error("Invalid fixture message");
      }
      calls.push({ threadId, text });
    },
  };

  let status: "ok" | "error" = "ok";
  try {
    await operation({ messaging });
  } catch {
    // Never pass provider exceptions (including nested causes) to the logger.
    status = "error";
  }
  console.info({ runId, status, count: calls.length, durationMs: performance.now() - start });
  return { runId, status, calls };
}
