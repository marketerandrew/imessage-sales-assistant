import { EMPTY_STATE, type ThreadState } from "../contracts";
import { runTurn } from "../demos/index";
import { getProviders, ProviderFailure } from "../providers/providers";
import { bindSender, bindSignals, type FixtureCall } from "../providers/sendblue";
import { admit, finish, type Gate } from "./admit";

type Context = Gate & {
  after: (work: () => Promise<void>) => void;
  calls?: FixtureCall[];
};

export const TURN_FAILED = "Something broke on my end, so I didn't get that done. Ask me again in a minute.";

export async function receive(request: Request, { after, calls = [], ...gate }: Context) {
  const admitted = await admit(request, gate);
  if (admitted instanceof Response) return admitted;
  const { rep, id, text, db } = admitted;
  const { config } = gate;

  after(async () => {
    let dots: ReturnType<typeof setInterval> | undefined;
    try {
      const key = [rep.sender, rep.line, rep.view];
      const result = await db.query<{ state: ThreadState }>(
        "SELECT state FROM thread_states WHERE sender=$1 AND line=$2 AND smart_view_id=$3", key,
      );
      const state = result.rows[0]?.state ?? structuredClone(EMPTY_STATE);
      const sendToRep = bindSender(config, rep, id, calls);
      // Acknowledge with a thumbs up outside the demo, and keep the typing dots alive while working.
      const signals = bindSignals(config, rep, id);
      if (state.mode === "normal") void signals.react("like");
      void signals.typing();
      dots = setInterval(() => void signals.typing(), 4000);
      let reply;
      try {
        reply = await runTurn({ text, state, providers: getProviders(config) });
      } catch (error) {
        clearInterval(dots);
        if (!(error instanceof ProviderFailure)) throw error;
        // ProviderFailure already logged the provider and operation without raw data.
        await sendToRep(error.message);
        return;
      }
      await db.query(
        `INSERT INTO thread_states (sender, line, smart_view_id, state) VALUES ($1,$2,$3,$4)
         ON CONFLICT (sender, line, smart_view_id) DO UPDATE SET state = EXCLUDED.state`,
        [...key, reply.state],
      );
      clearInterval(dots);
      for (const message of reply.texts) await sendToRep(message);
    } catch {
      console.error(JSON.stringify({ webhook: "sendblue", event: "turn_failed" }));
      // Tell the rep instead of going silent. Best effort: the failure is already logged.
      await bindSender(config, rep, id, calls)(TURN_FAILED).catch(() => {});
    } finally {
      clearInterval(dots);
    }
  });
  return finish("accepted");
}
