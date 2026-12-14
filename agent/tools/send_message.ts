import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description: "Send one iMessage to the rep now and keep working. For a slow lookup, call this alone before searching. For a split answer, send only the earlier texts here, one at a time. Your final reply sends the last text automatically.",
  inputSchema: z.object({
    text: z.string().min(1).describe("The message, exactly as the rep should see it."),
  }),
  async execute({ text }, ctx) {
    const meta = z.object({ handle: z.string().optional(), quiet: z.boolean() }).safeParse(ctx.channel?.metadata);
    if (ctx.channel?.continuationToken === "debug:rep" || meta.data?.quiet) {
      return { sent: false, preview: text, reason: "Test turn: nothing is sent to the phone." };
    }
    const [{ startupConfig }, { enrollment }, { bindSender }] = await Promise.all([
      import("../../lib/policy/config"), import("../../lib/thread/enrollment"), import("../../lib/providers/sendblue"),
    ]);
    const rep = enrollment(process.env);
    // Only in the enrolled rep's own thread, and only under a text the rep sent.
    if (!rep || ctx.channel?.continuationToken !== rep.sender) return { sent: false, reason: "Test turn: nothing is sent to the phone." };
    if (!meta.data?.handle) return { sent: false, reason: "No message from the rep to reply under." };
    await bindSender(startupConfig(), rep, meta.data.handle, [])(text);
    return { sent: true };
  },
});
