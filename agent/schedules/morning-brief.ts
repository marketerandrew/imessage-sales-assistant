import { defineSchedule } from "eve/schedules";
import { startupConfig } from "../../lib/policy/config";
import { enrollment } from "../../lib/thread/enrollment";
import sendblue from "../channels/sendblue";

const prompt = `It's the morning check-in. Scan the rep's Close territory and compare prior conversations with recent ZoomInfo signals.
Only if there's a concrete reason to call someone today, text the rep a short plain-text heads-up about who and why now.
Otherwise call no_reply without sending anything.`;

export default defineSchedule({
  cron: "0 8 * * 1-5",
  timezone: "America/New_York",
  async run({ to, waitUntil }) {
    const config = startupConfig();
    const rep = enrollment(process.env);
    if (!config.capabilities.schedules || !config.capabilities.send || !rep) return;

    const today = new Date().toISOString().slice(0, 10);
    const dispatch = async () => {
      try {
        await to(sendblue, { sender: rep.sender }).send(prompt, {
          auth: { authenticator: "schedule", principalType: "user", principalId: "rep", attributes: {} },
          idempotencyKey: `morning-brief:${today}`,
        });
      } catch {
        console.error(JSON.stringify({ event: "morning_brief_failed", reason: "channel_dispatch_failed" }));
      }
    };
    waitUntil(dispatch());
  },
});
