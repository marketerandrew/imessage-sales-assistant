import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ConnectError } from "@vercel/connect";
import { startupConfig } from "../../../lib/policy/config";
import { getZoomInfoToken } from "../../../lib/providers/zoominfo/token";
import { redactor } from "./shared";

type Server = "close" | "zoominfo";

export async function session<T>(server: Server, run: (client: Client, clean: (s: string) => string) => Promise<T>) {
  const close = server === "close";
  let token: string | undefined;
  let stage = "configuration";
  try {
    const { capabilities } = startupConfig();
    if (!(close ? capabilities.closeRead : capabilities.zoomInfoRead)) throw new Error("Read capability disabled");
    stage = "credentials";
    token = close ? process.env.CLOSE_API_KEY?.trim() : await getZoomInfoToken();
    if (!token) throw new Error("Missing credentials");
    const headers: Record<string, string> = close
      ? { "Close-API-Key": token, "Close-Scope": "mcp.read" }
      : { Authorization: `Bearer ${token}` };
    const url = new URL(close ? "https://mcp.close.com/mcp" : "https://mcp.zoominfo.com/mcp");
    const client = new Client({ name: "territory-reader", version: close ? "1.0" : "1.0.0" });
    try {
      stage = "connect";
      await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { redirect: "error", headers } }));
      stage = "request";
      return { ok: true as const, ...await run(client, redactor(token)) };
    } finally { await client.close(); }
  } catch (e) {
    const status = e instanceof StreamableHTTPError ? e.code : e instanceof ConnectError ? e.status : undefined;
    console.error(JSON.stringify({ event: "mcp_failure", server, stage, status }));
    const message = e instanceof Error ? e.message : "Request failed";
    const snippet = redactor(token)(message).slice(0, 300);
    return { ok: false as const, error: `${stage}${status ? ` (${status})` : ""}: ${snippet}` };
  }
}
