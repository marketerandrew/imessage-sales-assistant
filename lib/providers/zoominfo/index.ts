import { z } from "zod";
import type { CompanyMatch, MarketEvent, ZoomInfoReader } from "../../contracts";
// @ts-ignore TS5097: Node's native test runner requires the .ts extension.
import { SCENARIO } from "../../contracts.ts";
// @ts-ignore TS5097: Node's native test runner requires the .ts extension.
import { discover } from "./discovery.ts";

function host(value: string | null) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (url.username || url.password) return null;
    return url.hostname.replace(/^www\./, "").replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

type Company = { companyId: string; name: string; domain: string };

function match(domain: string, companies: Company[]): CompanyMatch {
  const exact = companies.filter(c => host(c.domain) === domain);
  const first = exact[0];
  if (!first) return { status: "none", reason: "No exact website match" };
  if (exact.some(c => c.companyId !== first.companyId)) {
    return { status: "ambiguous", reason: "Multiple companies share this website" };
  }
  return { status: "matched", companyId: first.companyId, name: first.name, domain };
}

function recent(events: MarketEvent[], companyId: string, since: string, now: string) {
  return events.filter(event => event.companyId === companyId &&
    Date.parse(event.date) >= Date.parse(since) && Date.parse(event.date) <= Date.parse(now));
}

export function fixtureZoomInfo({ withLaunch = true }: { withLaunch?: boolean } = {}): ZoomInfoReader {
  const { meridian, beacon, now } = SCENARIO;
  const companies = [meridian, beacon,
    { companyId: "zi_north", name: "North", domain: "shared.example" },
    { companyId: "zi_south", name: "South", domain: "shared.example" },
  ];
  const base = { date: new Date(Date.parse(now) - 86_400_000).toISOString(), observedAt: now,
    source: "ZoomInfo Scoops (fixture)", url: null };
  const events: MarketEvent[] = [{ ...base, id: "scoop_beacon", companyId: beacon.companyId,
    kind: "other", headline: "Beacon Freight wins a fleet safety award." }];
  if (withLaunch) events.push({ ...base, id: "scoop_meridian", companyId: meridian.companyId,
    kind: "product_launch", headline: "Meridian launches an AI assistant for recruiting teams." });
  return {
    async matchCompany(lead) { return match(host(lead.domain) ?? "", companies); },
    async recentEvents(companyId, since) { return recent(events, companyId, since, now).map(e => ({ ...e })); },
  };
}

const id = z.union([z.string().min(1), z.number().int()]).transform(String);
const companies = z.object({ data: z.array(z.object({
  id, attributes: z.object({ name: z.string(), website: z.string().nullish() }),
})) });
const signals = z.object({ results: z.array(z.object({
  company: z.object({ zoominfoCompanyId: id }),
  signals: z.array(z.object({
    signalType: z.string(), date: z.string(), summary: z.string().nullish(),
    details: z.object({
      title: z.string().nullish(), domain: z.string().nullish(), url: z.string().nullish(), link: z.string().nullish(),
      types: z.array(z.object({ type: z.string() })).nullish(),
    }).nullish(),
  })).default([]),
})) });

function kindOf(text: string): MarketEvent["kind"] {
  if (/\b(launch|unveil|introduc|releas|roll(s|ed|ing)? out|debut|new (product|feature|platform|app|assistant))/i.test(text)) return "product_launch";
  if (/\b(open(s|ed|ing)? (a |its |new )|new (office|facility|location|headquarters|plant|store|warehouse|branch))/i.test(text)) return "facility_opening";
  if (/\b(expan|acqui|funding|raise[sd]?|partner|merger|invest|appoint|hire[sd]?|names? .* as|growth)/i.test(text)) return "expansion";
  return "other";
}

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// Calls made in the same tick share one provider request.
function batch<V>(run: (keys: string[]) => Promise<Map<string, V>>) {
  let pending: { key: string; resolve(value: V | undefined): void; reject(error: unknown): void }[] = [];
  return (key: string) => new Promise<V | undefined>((resolve, reject) => {
    pending.push({ key, resolve, reject });
    if (pending.length === 1) setTimeout(async () => {
      const items = pending;
      pending = [];
      try {
        const found = await run([...new Set(items.map(item => item.key))]);
        for (const item of items) item.resolve(found.get(item.key));
      } catch (error) {
        for (const item of items) item.reject(error);
      }
    }, 25);
  });
}

const cache = new Map<string, { at: number; events: MarketEvent[] }>();

export function liveZoomInfo(auth: { getToken(): Promise<string> }): ZoomInfoReader {
  // ZoomInfo takes at most 10 websites or company ids per request, so larger sets go in consecutive requests.
  const tens = <T,>(items: T[]) => Array.from({ length: Math.ceil(items.length / 10) }, (_, i) => items.slice(i * 10, i * 10 + 10));
  const companyFor = batch<Company>(async websites => {
    const found = new Map<string, Company>();
    for (const group of tens(websites)) {
      const data = companies.parse(await discover(auth, { name: "search_companies", companyWebsites: group.map(w => `https://www.${w}`) }));
      for (const c of data.data) {
        const domain = host(c.attributes.website ?? null);
        if (domain && group.includes(domain) && !found.has(domain)) found.set(domain, { companyId: c.id, name: c.attributes.name, domain });
      }
    }
    return found;
  });
  // Batch paid signal enrichment by company ID, up to ten companies per request.
  const eventsFor = batch<MarketEvent[]>(async ids => {
    const observedAt = new Date().toISOString();
    const found = new Map<string, MarketEvent[]>();
    const results = [];
    for (const group of tens(ids)) {
      results.push(...signals.parse(await discover(auth, { name: "enrich_company_signals", companyIds: group })).results);
    }
    for (const result of results) {
      const companyId = result.company.zoominfoCompanyId;
      const seen = new Set<string>();
      found.set(companyId, result.signals.flatMap(s => {
        const types = s.details?.types?.map(t => t.type) ?? [];
        const headline = (s.details?.title ? `${s.details.title}. ${s.summary ?? ""}` : s.summary ?? "").trim().slice(0, 320);
        if (!headline || types.includes("Open Position") || !Number.isFinite(Date.parse(s.date))) return [];
        const key = hash(`${s.date}|${headline}`);
        if (seen.has(key)) return [];
        seen.add(key);
        const news = s.signalType.toLowerCase() === "news";
        return [{ id: `zi_${companyId}_${key}`, companyId, kind: kindOf(headline), date: s.date, observedAt, headline,
          source: news ? `ZoomInfo News${s.details?.domain ? ` (${s.details.domain})` : ""}` : "ZoomInfo Scoops",
          url: s.details?.url ?? s.details?.link ?? null } satisfies MarketEvent];
      }));
    }
    return found;
  });
  return {
    async matchCompany(lead) {
      const website = host(lead.domain);
      if (!website) return { status: "none", reason: "Missing or invalid website" };
      try {
        const company = await companyFor(website);
        return company ? { status: "matched", ...company } : { status: "none", reason: "No exact website match" };
      } catch (error) {
        console.error(JSON.stringify({ event: "zoominfo_error", operation: "matchCompany", reason: error instanceof Error ? error.name : "error" }));
        return { status: "unavailable", reason: "ZoomInfo company search failed" };
      }
    },
    // Fallback when the website finds nothing: accept a company only when its name is the same after
    // dropping case, punctuation and company suffixes.
    async matchByName(lead) {
      const plain = (text: string) => text.toLowerCase().replace(/&/g, "and")
        .replace(/\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
      const wanted = plain(lead.name);
      if (!wanted || lead.name === lead.domain) return { status: "none", reason: "No company name to search" };
      try {
        const data = companies.parse(await discover(auth, { name: "search_companies", companyName: lead.name }));
        const same = data.data.filter(c => plain(c.attributes.name) === wanted);
        const first = same[0];
        if (!first) return { status: "none", reason: "No company with that exact name" };
        if (same.length > 1) return { status: "ambiguous", reason: "Several companies share that name" };
        return { status: "matched", companyId: first.id, name: first.attributes.name,
          domain: host(first.attributes.website ?? null) ?? lead.domain ?? "" };
      } catch {
        return { status: "unavailable", reason: "ZoomInfo company search failed" };
      }
    },
    async recentEvents(companyId, since) {
      const now = new Date().toISOString();
      const hit = cache.get(companyId);
      if (hit && Date.now() - hit.at < 600_000) return recent(hit.events, companyId, since, now).slice(0, 15);
      let events: MarketEvent[];
      try { events = (await eventsFor(companyId)) ?? []; }
      catch (error) {
        console.error(JSON.stringify({ event: "zoominfo_error", operation: "recentEvents", reason: error instanceof Error ? error.name : "error" }));
        throw error;
      }
      cache.set(companyId, { at: Date.now(), events });
      return recent(events, companyId, since, now).slice(0, 15);
    },
  };
}
