import { defineMcpClientConnection } from "eve/connections";
import { startupConfig } from "../../lib/policy/config";
import { trimConnectionOutput } from "../../lib/providers/trim";

// Allow only read, research and enrichment tools. Never expose ZoomInfo writes.
const READ = ["search_companies", "search_contacts", "search_scoops", "search_intent", "lookup",
  "enrich_company_signals", "enrich_companies", "enrich_contacts", "account_research", "contact_research",
  "get_recommended_contacts", "find_similar_companies", "find_similar_contacts", "get_gtm_context"];

export default defineMcpClientConnection({
  url: "https://mcp.zoominfo.com/mcp",
  listingTimeoutMs: 25000,
  description: "ZoomInfo GTM.AI: find and enrich companies and contacts (titles, direct phones, emails), dated news and scoop signals, intent topics, recommended and similar contacts, and account or contact research.",
  // The enrolled rep signed in once through Vercel Connect. The model never sees the token.
  auth: {
    getToken: async () => {
      if (!startupConfig().capabilities.zoomInfoRead) throw new Error("ZoomInfo is not connected");
      const { getZoomInfoToken } = await import("../../lib/providers/zoominfo/token");
      return { token: await getZoomInfoToken() };
    },
  },
  tools: { allow: READ },
  toolCall: { toModelOutput: trimConnectionOutput(16000) },
  // Runs before every call: refuse anything off the list, then take a turn in the
  // shared queue, because ZoomInfo answers 429 past about one request a second.
  approval: async ({ toolName }) => {
    if (!READ.includes(toolName.replace(/^zoominfo__/, ""))) return { type: "denied", reason: "That ZoomInfo tool is not enabled." };
    const { spaced } = await import("../../lib/providers/zoominfo/discovery");
    await spaced(async () => {});
    return "not-applicable";
  },
});
