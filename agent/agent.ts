import { defineAgent } from "eve";
import { defineDynamic } from "eve/models";
import { startupConfig } from "../lib/policy/config";
import { closeApproval } from "./connections/close";
import zoominfo from "./connections/zoominfo";

const BLOCKED = /^(delete|send|merge|bulk|rent|sms|call|create_workflow|create_pipeline|create_lead_status|create_opportunity_status|propose)_/;
const WRITES = /^(create|update|delete|send|merge|upsert|manage|submit|log|cancel|rent|schedule|start|apply|propose|bulk|set|pin|unpin|mark|snooze|open)_|^enrich_field$/;
const REASONING = ["minimal", "low", "medium", "high"] as const;

export default defineAgent({
  // AI_MODEL is a Vercel AI Gateway model id and AI_REASONING its optional effort, both read at run time.
  // The gateway uses AI_GATEWAY_API_KEY.
  model: defineDynamic(() => {
    const model = process.env.AI_MODEL?.trim();
    if (!startupConfig().capabilities.model || !model) throw new Error("The AI model is not enabled");
    const reasoning = REASONING.find(level => level === process.env.AI_REASONING?.trim());
    return reasoning ? { model, reasoning } : model;
  }),
  // No bash, file, web or subagent tools: the agent works only through the Close and ZoomInfo connections,
  // so no turn ever opens a sandbox.
  defaultTools: false,
  experimental: { workflow: { modelCallsPerStep: 4 } },
  approval: context => {
    const { toolName, toolAnnotations } = context;
    const denied = { type: "denied", reason: "This tool is not allowed." } as const;
    if (toolAnnotations?.destructiveHint === true) return denied;
    const separator = toolName.indexOf("__");
    // Local tools include send_message, which can only reply to the enrolled rep.
    if (separator === -1) return undefined;
    const name = toolName.slice(separator + 2);
    if (BLOCKED.test(name)) return denied;
    if (toolName.startsWith("close__")) return closeApproval(context);
    if (WRITES.test(name)) return denied;
    if (toolName.startsWith("zoominfo__")) {
      const filter = zoominfo.tools;
      if (!filter || !("allow" in filter) || !filter.allow.includes(name)) return denied;
    }
    return undefined;
  },
});
