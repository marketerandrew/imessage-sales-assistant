import { createHash } from "node:crypto";
import { defineMemoryProvider } from "eve/memory";
import { defineTool } from "eve/tools";
import type { Pool } from "pg";
import { z } from "zod";

let ready: Promise<Pool> | undefined;

async function initialize(connectionString: string) {
  const { Pool } = await import("pg");
  const db = new Pool({ connectionString, connectionTimeoutMillis: 3000, statement_timeout: 5000, allowExitOnIdle: true });
  // The pool discards broken idle clients. Never forward driver errors to logs.
  db.on("error", () => {});
  try {
    await db.query(`
      SELECT pg_advisory_xact_lock(hashtext('agent_memories_init'));
      CREATE TABLE IF NOT EXISTS agent_memories (
        scope_key text NOT NULL, id text NOT NULL, content text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (scope_key, id)
      );
    `);
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}

async function database() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("Memory unavailable");
  return ready ??= initialize(url).catch(error => {
    ready = undefined;
    throw error;
  });
}

function safe(value: string) {
  return !value.includes("\0") &&
    !/(?:password|passwd|secret|token|api[-_ ]?key|authorization)["']?(?:[:=]|\s+\S)/i.test(value) &&
    !/\b(?:api_[\w.-]{16,}|vcp_[\w-]+|ya29\.[\w-]+|[a-f0-9]{32,})\b/i.test(value) &&
    !/\b(?:bearer\s+|eyJ[\w-]+\.[\w-]+\.|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16}|AIza[\w-]{20})/i.test(value) &&
    !/-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/]+:[^\s/]+@/i.test(value);
}

const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/).refine(safe);
const saveInput = z.object({
  id: key.optional(),
  content: z.string().max(400).trim().min(1).refine(safe, "Never store credentials or tokens."),
});
const forgetInput = z.object({ id: key });

async function save(scope: string, id: string, content: string) {
  const client = await (await database()).connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent sessions so pruning sees every earlier save for this rep.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('agent_memories'), hashtext($1))", [scope]);
    await client.query(`
      INSERT INTO agent_memories (scope_key, id, content, updated_at)
      VALUES ($1, $2, $3, statement_timestamp())
      ON CONFLICT (scope_key, id) DO UPDATE SET content = EXCLUDED.content, updated_at = EXCLUDED.updated_at
    `, [scope, id, content]);
    await client.query(`
      DELETE FROM agent_memories WHERE scope_key = $1 AND id IN (
        SELECT id FROM agent_memories WHERE scope_key = $1 ORDER BY updated_at DESC, id OFFSET 40
      )
    `, [scope]);
    await client.query("COMMIT");
    client.release();
  } catch (error) {
    // Discard the connection to roll back even if the driver lost contact.
    client.release(true);
    throw error;
  }
}

export function pgMemory() {
  return defineMemoryProvider({
    recall: {
      async "turn.started"(ctx) {
        try {
          const db = await database();
          const { rows } = await db.query<{ id: string; content: string }>(`
            SELECT id, content FROM agent_memories WHERE scope_key = $1 ORDER BY updated_at DESC, id LIMIT 25
          `, [ctx.memory.scope.key]);
          let remaining = 6000;
          const messages = [];
          for (const { id, content } of rows) {
            if (content.length > remaining) break;
            messages.push({ id, content });
            remaining -= content.length;
          }
          return { messages };
        } catch {
          return { messages: [] };
        }
      },
    },
    async tools(ctx) {
      const scope = ctx.memory.scope.key;
      return {
        save: defineTool({
          description: "Save one durable rep fact. Reuse a short ID to update it. Never save credentials or simulated events.",
          inputSchema: saveInput,
          async execute(input) {
            const parsed = saveInput.safeParse(input);
            if (!parsed.success) return { saved: false, error: "Invalid memory" };
            const { content } = parsed.data;
            const id = parsed.data.id ?? createHash("sha256").update(content).digest("hex").slice(0, 24);
            try {
              await save(scope, id, content);
              return { saved: true, id };
            } catch {
              return { saved: false, error: "Memory unavailable" };
            }
          },
        }),
        forget: defineTool({
          description: "Delete a remembered rep fact by ID.",
          inputSchema: forgetInput,
          async execute({ id }) {
            try {
              const client = await (await database()).connect();
              try {
                await client.query("BEGIN");
                await client.query("SELECT pg_advisory_xact_lock(hashtext('agent_memories'), hashtext($1))", [scope]);
                const result = await client.query("DELETE FROM agent_memories WHERE scope_key = $1 AND id = $2", [scope, id]);
                await client.query("COMMIT");
                client.release();
                return { deleted: result.rowCount === 1 };
              } catch (error) {
                client.release(true);
                throw error;
              }
            } catch {
              return { deleted: false, error: "Memory unavailable" };
            }
          },
        }),
      };
    },
  });
}
