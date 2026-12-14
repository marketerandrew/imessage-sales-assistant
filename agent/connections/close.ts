import { defineMcpClientConnection } from "eve/connections";
import type { ApprovalPolicy } from "eve/tools/approval";
import { startupConfig } from "../../lib/policy/config";
import { trimConnectionOutput } from "../../lib/providers/trim";

const READ = ["fetch_smart_view", "find_smart_views", "list_objects", "aggregate_objects", "describe_fields",
  "fetch_objects", "find_leads", "find_contacts", "find_notes", "find_activities", "find_opportunities",
  "find_tasks", "fetch_email", "fetch_sms", "fetch_meeting", "fetch_meeting_transcript", "find_lead_statuses",
  "find_pipelines_and_opportunity_statuses", "org_users"];

const WRITE_SAFE = ["create_note", "create_task", "create_draft_email", "create_lead", "create_contact",
  "create_opportunity", "create_comment", "log_call"] as const;

// Both approval layers enforce the same policy even for calls made directly by name.
export const closeApproval: ApprovalPolicy = ({ toolName, toolAnnotations, session }) => {
  const name = toolName.replace(/^close__/, "");
  const read = READ.includes(name);
  if (toolAnnotations?.destructiveHint === true || (!read && !WRITE_SAFE.some(tool => tool === name))) {
    return { type: "denied", reason: "Destructive or unlisted Close tools are not allowed." };
  }
  if (read) return "not-applicable";
  const caller = session.auth.current;
  if (startupConfig().capabilities.closeWrite && caller?.authenticator === "sendblue" &&
      caller.principalType === "user" && caller.principalId === "rep") {
    return "not-applicable";
  }
  return { type: "denied", reason: "Close writes are only allowed on live rep turns when enabled." };
};

export default defineMcpClientConnection({
  url: "https://mcp.close.com/mcp",
  listingTimeoutMs: 25000,
  description: "Read Close CRM records and activity. When enabled, create records, log calls and save unsent email drafts. No deletes or sending.",
  headers: () => {
    const key = process.env.CLOSE_API_KEY?.trim();
    const { closeRead, closeWrite } = startupConfig().capabilities;
    if (!closeRead || !key) throw new Error("Close is not connected");
    return { "Close-API-Key": key, "Close-Scope": closeWrite ? "mcp.write_safe" : "mcp.read" };
  },
  tools: { allow: [...READ, ...WRITE_SAFE] },
  toolCall: { toModelOutput: trimConnectionOutput(16000) },
  approval: closeApproval,
});
