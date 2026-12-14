import { SCENARIO, type Providers } from "../contracts";
import { fixedClock } from "../policy/clock";
import type { resolveConfig } from "../policy/config";
import { enrollment } from "../thread/enrollment";
import { fixtureClose, liveClose } from "./close/index";
import { fixtureModel, liveModel } from "./model/index";
import { fixtureZoomInfo, liveZoomInfo } from "./zoominfo/index";
import { getZoomInfoToken } from "./zoominfo/token";

export type Config = ReturnType<typeof resolveConfig>;

export class ProviderFailure extends Error {
  constructor(provider: string, operation: string) {
    super(`I couldn't reach ${provider} just now. Give it a minute and ask me again.`);
    console.error(JSON.stringify({ event: "provider_failure", provider, operation }));
  }
}

async function checked<T>(provider: string, operation: string, run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch { throw new ProviderFailure(provider, operation); }
}

function meridianModel() {
  return fixtureModel(({ schema, system, prompt }) => {
    if (schema) {
      const { company, history, events } = JSON.parse(prompt);
      if (company !== SCENARIO.meridian.name ||
          !history.some((item: { id: string }) => item.id === "note_provider") ||
          !events.some((item: { id: string }) => item.id === "scoop_meridian")) return null;
      return {
        objectionId: "note_provider", eventId: "scoop_meridian", contactId: null,
        why: "Yesterday’s launch opens a conversation about candidate messaging, not replacing the sales team’s provider.",
        opener: "How does your new assistant handle interview changes from candidates?",
      };
    }
    if (system.startsWith("Classify")) return "unknown";
    return "How could an embedded messaging API help your customers reschedule interviews inside the assistant?";
  });
}

async function offline(): Promise<never> {
  throw new Error("Provider not connected");
}

export function disconnected({ close, zoominfo, model }: Providers, modelOnly = false) {
  const missing = [];
  if (!modelOnly && close.listLeads === offline) missing.push("Close");
  if (!modelOnly && zoominfo.matchCompany === offline) missing.push("ZoomInfo");
  if (model.text === offline) missing.push("AI model");
  return missing.join(", ");
}

export function getProviders({ mode, capabilities }: Config): Providers {
  if (mode === "fixture") return {
    clock: fixedClock(new Date(SCENARIO.now)),
    close: fixtureClose(), zoominfo: fixtureZoomInfo(), model: meridianModel(),
  };

  const apiKey = process.env.CLOSE_API_KEY?.trim();
  const smartViewId = enrollment(process.env)?.view;
  const connector = process.env.ZOOMINFO_GRANT_REF?.trim();
  const model = process.env.AI_MODEL?.trim();
  const close = capabilities.closeRead && apiKey && smartViewId ? liveClose({ apiKey, smartViewId }) : null;
  const zoominfo = capabilities.zoomInfoRead && connector ? liveZoomInfo({ getToken: getZoomInfoToken }) : null;
  const ai = capabilities.model && model && process.env.AI_GATEWAY_API_KEY?.trim() ? liveModel({ model }) : null;
  return {
    clock: { now: () => new Date() },
    close: close ? {
      listLeads: limit => checked("Close", "listLeads", () => close.listLeads(limit)),
      history: id => checked("Close", "history", () => close.history(id)),
      contacts: id => checked("Close", "contacts", () => close.contacts(id)),
    } : { listLeads: offline, history: offline, contacts: offline },
    zoominfo: zoominfo ? {
      matchCompany: lead => checked("ZoomInfo", "matchCompany", async () => {
        const match = await zoominfo.matchCompany(lead);
        if (match.status === "unavailable") throw new Error(match.reason);
        return match;
      }),
      recentEvents: (id, since) => checked("ZoomInfo", "recentEvents", () => zoominfo.recentEvents(id, since)),
    } : { matchCompany: offline, recentEvents: offline },
    model: ai ? {
      text: input => checked("AI model", "text", () => ai.text(input)),
      object: input => checked("AI model", "object", () => ai.object(input)),
    } : { text: offline, object: offline },
  };
}
