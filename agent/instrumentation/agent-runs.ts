import { agentRuns } from "eve/instrumentation/otel";

// Keep every span, but never its inputs or outputs: prompts, tool arguments and tool results here carry CRM
// records and phone numbers, and those stay out of traces.
export default agentRuns({
  exportPolicy: {
    span: () => ({ redact: true, inputs: true, outputs: true }),
  },
});
