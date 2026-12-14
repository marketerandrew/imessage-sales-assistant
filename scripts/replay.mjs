import "../lib/thread/register.mjs";
import { resolveConfig } from "../lib/policy/config.ts";
import { withDatabase } from "../tests/fixtures/database.mjs";
import { rep } from "../tests/fixtures/enrollment.mjs";

const { receive } = await import("../lib/thread/receive.ts");
const texts = process.argv.slice(2);
if (!texts.length) throw new Error('Usage: node scripts/replay.mjs "text" ["text"...]');

const env = {
  REP_PHONE: rep.sender, SENDBLUE_LINE: rep.line, CLOSE_SMART_VIEW_ID: rep.smartViewId,
  SENDBLUE_WEBHOOK_SECRET: crypto.randomUUID(),
};
const config = resolveConfig(env);
await withDatabase(async (db, { pid, port }) => {
  console.error(`Disposable Postgres ${pid} on 127.0.0.1:${port}`);
  for (const content of texts) {
    const request = new Request("http://127.0.0.1/api/sendblue/receive", {
      method: "POST",
      headers: { "sb-signing-secret": env.SENDBLUE_WEBHOOK_SECRET },
      body: JSON.stringify({
        is_outbound: false, service: "iMessage", status: "RECEIVED", message_type: "message",
        message_handle: crypto.randomUUID(), content, group_id: "",
        from_number: rep.sender, number: rep.sender, to_number: rep.line, sendblue_number: rep.line,
      }),
    });
    const calls = [];
    let pending;
    const response = await receive(request, { db, config, env, calls, after: work => { pending = work; } });
    if (!response.ok || !pending) throw new Error("Replay was not accepted");
    await pending();
    for (const reply of calls) console.log(reply.text);
  }
});
