import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description: "Put an iMessage tapback on the rep's most recent text, the way a person reacts to a message instead of replying. Entirely optional: use it only when a reaction is the natural response.",
  inputSchema: z.object({
    reaction: z.enum(["love", "like", "dislike", "laugh", "emphasize", "question"]),
  }),
  async execute({ reaction }, ctx) {
    const meta = z.object({ handle: z.string().min(1), quiet: z.boolean() }).safeParse(ctx.channel?.metadata);
    if (!meta.success) return { sent: false, reason: "No message to react to." };
    if (meta.data.quiet) return { sent: false, reason: "Test turn: nothing is sent to the phone." };
    const [{ startupConfig }, { enrollment }, { bindSignals }] = await Promise.all([
      import("../../lib/policy/config"), import("../../lib/thread/enrollment"), import("../../lib/providers/sendblue"),
    ]);
    const rep = enrollment(process.env);
    // Only in the enrolled rep's own thread.
    if (!rep || ctx.channel?.continuationToken !== rep.sender) return { sent: false, reason: "Not the rep's thread." };
    await bindSignals(startupConfig(), rep, meta.data.handle).react(reaction);
    return { sent: true };
  },
});
