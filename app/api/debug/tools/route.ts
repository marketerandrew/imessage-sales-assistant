import { session } from "../mcp";
import { authorized, json } from "../shared";

async function list(server: "close" | "zoominfo") {
  const result = await session(server, async (client, clean) => {
    const tools = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor });
      for (const { name, inputSchema } of page.tools) {
        tools.push({ name: clean(name), inputSchema: JSON.parse(JSON.stringify(inputSchema,
          (_, value) => typeof value === "string" ? clean(value) : value)) });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return { tools };
  });
  return result.ok ? result : { ...result, tools: [] };
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 404 });
  const [close, zoominfo] = await Promise.all([list("close"), list("zoominfo")]);
  return json({ close, zoominfo });
}
