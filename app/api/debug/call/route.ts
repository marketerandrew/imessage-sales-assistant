import { z } from "zod";
import { session } from "../mcp";
import { authorized, json } from "../shared";

const body = z.strictObject({
  server: z.enum(["close", "zoominfo"]), tool: z.string(), args: z.record(z.string(), z.unknown()),
});
// Mirror the private reader allowlists. Never forward arbitrary redemption options.
const closeReads = new Set(["fetch_smart_view", "list_objects", "fetch_objects", "find_activities", "find_notes", "find_contacts"]);
// Allow only listed ZoomInfo reads and keep requested pages small.
const zoomReads = new Set(["search_companies", "search_scoops", "enrich_company_signals", "account_research", "lookup"]);
const zoomArgs = (args: Record<string, unknown>) => ({ ...args,
  ...(typeof args.pageSize === "number" ? { pageSize: Math.min(args.pageSize, 10) } : {}) });

export async function POST(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 404 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid call" }, 400);
  const { server, tool, args } = parsed.data;
  const allowed = server === "close" ? (closeReads.has(tool) ? args : null)
    : zoomReads.has(tool) ? zoomArgs(args) : null;
  if (!allowed) return json({ error: "Tool or arguments not allowed" }, 403);
  const response = await session(server, async (client, clean) => {
    const result = await client.callTool({ name: tool, arguments: allowed });
    if (result.isError) console.error(JSON.stringify({ event: "tool_failure", server, tool }));
    return { raw: clean(JSON.stringify(result)).slice(0, 12000) };
  });
  if (!response.ok) return json(response, 502);
  return new Response(response.raw, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" } });
}
