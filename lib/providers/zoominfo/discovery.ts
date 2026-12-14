import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Read and enrichment tools only. Argument shapes match ZoomInfo MCP tools/list.
type Search = { name: "search_companies"; companyWebsites: string[] }
  | { name: "search_companies"; companyName: string }
  | { name: "enrich_company_signals"; companyIds: string[] };

// ZoomInfo allows about one request a second: run calls one at a time, spaced, and retry on 429.
let chain: Promise<unknown> = Promise.resolve();
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Every ZoomInfo request in this process takes a turn here, including the Eve connection's tool calls.
export function spaced<T>(work: () => Promise<T>, gapMs = 1500): Promise<T> {
  const run = chain.then(work);
  chain = run.catch(() => {}).then(() => pause(gapMs));
  return run;
}

export function discover(auth: { getToken(): Promise<string> }, search: Search): Promise<unknown> {
  return spaced(async () => {
    for (let attempt = 0; ; attempt++) {
      try { return await once(auth, search); }
      catch (error) {
        if (attempt >= 3 || !(error instanceof Error && /429|Too many requests/i.test(error.message))) throw error;
        await pause(1500 * (attempt + 1));
      }
    }
  });
}

async function once(auth: { getToken(): Promise<string> }, search: Search): Promise<unknown> {
  const { name } = search;
  let args;
  switch (name) {
    case "search_companies":
      args = "companyName" in search
        ? { companyName: search.companyName, pageSize: 5, redeem: false }
        : { companyWebsite: search.companyWebsites.slice(0, 10).join(","), pageSize: 25, redeem: false };
      break;
    case "enrich_company_signals":
      args = { zoominfoCompanyIds: search.companyIds.slice(0, 10).map(Number), signalTypes: ["NEWS", "SCOOP"],
        userIntent: "Find recent dated company events that give a sales rep a new reason to call this account." };
      break;
    default:
      throw new Error("ZoomInfo tool not allowed");
  }

  const token = await auth.getToken();
  if (!token) throw new Error("Missing ZoomInfo token");
  const client = new Client({ name: "territory-reader", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("https://mcp.zoominfo.com/mcp"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
  });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error("ZoomInfo discovery failed");
    if (result.structuredContent) return result.structuredContent;
    const first = Array.isArray(result.content) && result.content[0];
    if (first?.type !== "text") throw new Error("Expected ZoomInfo JSON");
    return JSON.parse(first.text);
  } finally {
    await client.close();
  }
}
