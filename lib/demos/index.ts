import { buildCallCards } from "../brain/cards";
import { renderCard, renderCards, whyProduct } from "../brain/render";
import type { Demo, Reply, Turn } from "../contracts";
import { disconnected } from "../providers/providers";
import { demoTurn, endDemo, startDemo, wantsDemo, wantsExit } from "../sim/index";

function offline(missing: string) {
  return `I can't reach ${missing.split(", ").join(" or ")} right now. Check the connection and text me again.`;
}

const sim: Demo = {
  id: "sim",
  match: ({ state, text }) => state.mode === "demo" || wantsDemo(text),
  async handle(turn) {
    if (turn.state.mode !== "demo") return startDemo(turn.state);
    return wantsExit(turn.text) ? endDemo(turn.state) : demoTurn(turn);
  },
};

const whoToCall: Demo = {
  id: "who-to-call",
  match: ({ text }) => /\bwho(?:m)?\s+(?:(?:should|can|do|could)\s+(?:i|we)|to)\s+call\b/i.test(text),
  async handle({ state, providers }) {
    const missing = disconnected(providers);
    const lastCards = missing ? [] : await buildCallCards(providers);
    return {
      texts: missing ? [offline(missing)] : renderCards(lastCards),
      state: { ...state, lastCards, active: lastCards.length === 1 ? lastCards[0] : null },
    };
  },
};

const select: Demo = {
  id: "select",
  match: ({ text }) => /^\d+$/.test(text.trim()),
  async handle({ text, state }) {
    const active = state.lastCards[Number(text) - 1];
    const count = state.lastCards.length;
    if (!active) return { texts: [count
      ? count === 1 ? "I only have one account on the list. Reply 1." : `I only have ${count} accounts on the list. Reply 1 to ${count}.`
      : "I don't have a list going. Text “Who should I call?” and I'll pull one."], state };
    return { texts: renderCard(active), state: { ...state, active } };
  },
};

const product: Demo = {
  id: "why-product",
  match: ({ text }) => /\bwhy\b.*\bproduct\b/i.test(text),
  async handle({ state, providers }) {
    if (!state.active) return { texts: ["Which account? Text “Who should I call?” first, then pick one."], state };
    const missing = disconnected(providers, true);
    return { texts: missing ? [offline(missing)] : await whyProduct(state.active, providers.model), state };
  },
};

const ping: Demo = {
  id: "ping",
  match: ({ text }) => text.trim().toLowerCase() === "ping",
  async handle({ state }) {
    return { texts: ["pong"], state };
  },
};

export const demos: Demo[] = [sim, whoToCall, select, product, ping];

export async function runTurn(turn: Turn): Promise<Reply> {
  const demo = demos.find(d => d.match(turn));
  if (demo) return demo.handle(turn);
  return { texts: ["I'm here to help you pick who to call. Text “Who should I call?” to start."], state: turn.state };
}
