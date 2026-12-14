import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
// @ts-ignore TS5097: native Node tests require the explicit TypeScript extension.
import { SCENARIO, type CloseReader, type Contact, type CloseEvidence } from "../../contracts.ts";

function cap(limit: number) {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Math.min(20, Math.floor(limit));
}

export function fixtureClose(): CloseReader {
  const { meridian, beacon, now } = SCENARIO;
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - 6);
  const conversation = { leadId: meridian.leadId, date: date.toISOString(), contactId: "contact_revenue" };
  const history: CloseEvidence[] = [
    { ...conversation, id: "note_provider", kind: "note", author: "Fixture Rep", text: "We want to keep our existing messaging provider for the sales team." },
    { ...conversation, id: "email_question", kind: "email", author: "Fixture Rep", text: "Would your team consider changing messaging providers?" },
    { ...conversation, id: "email_reply", kind: "email", author: "River Example", text: "Re: Messaging. We are staying with our provider for now." },
    { id: "note_freight", leadId: beacon.leadId, kind: "note", date: date.toISOString(), author: "Fixture Rep", contactId: "contact_freight", text: "Confirmed the warehouse delivery hours." },
  ];
  const contacts: Contact[] = [
    { id: "contact_revenue", leadId: meridian.leadId, name: "River Example", title: "VP of Revenue", phone: "+12025550101", email: `river@${meridian.domain}`, doNotContact: false },
    { id: "contact_sales", leadId: meridian.leadId, name: "Sky Example", title: "Director of Sales", phone: "+12025550102", email: `sky@${meridian.domain}`, doNotContact: false },
    { id: "contact_blocked", leadId: meridian.leadId, name: "Ash Example", title: "Chief Revenue Officer", phone: "+12025550103", email: `ash@${meridian.domain}`, doNotContact: true },
    { id: "contact_freight", leadId: beacon.leadId, name: "Lake Example", title: "Operations Manager", phone: "+12025550104", email: `lake@${beacon.domain}`, doNotContact: false },
  ];
  return {
    async listLeads(limit) {
      return [meridian, beacon].slice(0, cap(limit)).map(({ leadId: id, name, domain }) => ({ id, name, domain }));
    },
    async history(id) { return structuredClone(history.filter(row => row.leadId === id)); },
    async contacts(id) { return structuredClone(contacts.filter(row => row.leadId === id)); },
  };
}

const allowed = new Set(["fetch_smart_view", "list_objects", "fetch_objects", "find_activities", "find_notes", "find_contacts"]);

export async function readTool(client: Client, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!allowed.has(name)) throw new Error("Close tool not allowed");
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`Close ${name} failed`);
  return result;
}

type Row = Record<string, unknown>;

function record(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function string(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function payload(result: unknown): unknown {
  if (!record(result)) return result;
  if (result.structuredContent != null) return result.structuredContent;
  if (!Array.isArray(result.content)) return result;
  for (const part of result.content) {
    if (part?.type !== "text") continue;
    try { return JSON.parse(part.text); }
    catch { continue; } // Skip prose alongside JSON.
  }
  return result;
}

function unknownShape(data: unknown) {
  const entries = record(data) ? Object.entries(data) : [];
  console.warn({
    event: "close.unknown_shape",
    keys: entries.map(([key]) => /^[a-z][A-Za-z_]*$/.test(key) ? key : "[redacted]"),
    counts: entries.map(([, value]) => Array.isArray(value) ? value.length : null),
  });
}

function rowsOf(result: unknown): Row[] {
  const data = payload(result);
  const pending = [data];
  let empty = false;
  while (pending.length) {
    const value = pending.shift();
    if (Array.isArray(value)) {
      if (!value.length) empty = true;
      const rows = value.filter((row): row is Row => record(row) && !!string(row.id));
      if (rows.length) return rows;
    } else if (record(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (key !== "not_found" && (Array.isArray(child) || record(child))) pending.push(child);
      }
    }
  }
  if (!empty && !(record(data) && Array.isArray(data.not_found) && data.not_found.length)) unknownShape(data);
  return [];
}

function confirmView(result: unknown, id: string) {
  const data = payload(result);
  const nested = record(data) ? data.smart_view ?? data.saved_search ?? data.data ?? data.result : null;
  const view = record(nested) ? nested : data;
  if (record(view) && (view.id == null || view.id === id)) {
    const type = view.object_type ?? view.s_type ?? view.entity_type ?? view.type;
    if (type === "lead") return;
    if (type != null) throw new Error("Expected a Close lead Smart View");
  }
  unknownShape(data);
  throw new Error("Cannot verify Close Smart View");
}

function ref(value: unknown) {
  return string(value)?.replace(/^ref:/, "") ?? null;
}
function dateOf(row: Row) {
  const value = string(row.activity_at ?? row.date_created ?? row.date);
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}

function activityKind(row: Row) {
  switch (string(row.type ?? row.activity_type ?? row._type)?.replace(/^activity\./, "")) {
    case "call": case "meeting": return "call";
    case "email": case "sms": return "email";
    default: return null;
  }
}

function domain(value?: string | null) {
  if (!value) return null;
  try { return new URL(value.includes("://") ? value : `https://${value}`).hostname.replace(/^www\./, "") || null; }
  catch { return null; }
}

const OBJECTION_PHRASES = ["not interested", "already using", "already use", "happy with", "no budget", "too expensive",
  "not a priority", "bad timing", "not right now", "went with", "chose", "existing provider", "current provider",
  "in-house", "not a fit", "circle back", "next quarter", "next year"];

export function liveClose(opts: { apiKey: string; smartViewId: string }): CloseReader {
  const smartViewId = opts.smartViewId?.trim();
  if (!smartViewId) throw new Error("Close Smart View ID required");
  const apiKey = opts.apiKey?.trim();
  if (!apiKey) throw new Error("Close API key required");
  const members = new Set<string>();
  function requireMember(leadId: string) {
    if (!members.has(leadId)) throw new Error("Lead outside Close Smart View selection");
  }
  async function session<T>(run: (client: Client) => Promise<T>) {
    const client = new Client({ name: "territory-reader", version: "1.0" });
    const transport = new StreamableHTTPClientTransport(new URL("https://mcp.close.com/mcp"), {
      requestInit: { redirect: "error", headers: { "Close-API-Key": apiKey, "Close-Scope": "mcp.read" } },
    });
    try {
      await client.connect(transport);
      return await run(client);
    } finally { await client.close(); }
  }
  return {
    async listLeads(limit) {
      members.clear();
      const count = cap(limit);
      if (!count) return [];
      return session(async client => {
        confirmView(await readTool(client, "fetch_smart_view", { id: smartViewId, include_query: true }), smartViewId);
        // Only leads that can produce a call card: a website, and notes that record an objection.
        const list = (noteFilters: unknown[]) => readTool(client, "list_objects", {
          include_types: ["lead"],
          filters: [{ filter_type: "saved_search", saved_search_ids: [smartViewId] },
            { filter_type: "has_related", related_object_type: ["note"], related_filters: noteFilters },
            { filter_type: "exists", field: "url", is_set: true }],
          columns: ["name", "url"],
          limit: count,
        });
        let rows = rowsOf(await list([{ filter_type: "text", field: "note", mode: "phrase", text: OBJECTION_PHRASES }]));
        if (!rows.length) rows = rowsOf(await list([]));
        const leads = rows.flatMap(row => {
          const id = string(row.id);
          if (!id || row.type !== "lead" || !Array.isArray(row.fields)) return [];
          // Some leads have no name in Close. Their website stands in until ZoomInfo names the company.
          const host = domain(string(row.fields[1]));
          const name = string(row.fields[0]) ?? host;
          return name ? [{ id, name, domain: host }] : [];
        }).slice(0, count);
        for (const lead of leads) members.add(lead.id);
        return leads;
      });
    },
    async contacts(leadId) {
      requireMember(leadId);
      return session(async client => {
        const result = await readTool(client, "find_contacts", { lead_ids: [leadId] });
        return rowsOf(result).flatMap(row => {
          const id = string(row.id);
          if (!id || !Array.isArray(row.fields) || ref(row.fields[4]) !== leadId) return [];
          const [rawName, email, phone, title] = row.fields;
          const name = string(rawName);
          return name ? [{
            id, leadId, name, email: string(email), phone: string(phone), title: string(title),
            doNotContact: row.do_not_contact === true || row.doNotContact === true,
          }] : [];
        });
      });
    },
    async history(leadId) {
      requireMember(leadId);
      return session(async client => {
        const evidence = new Map<string, CloseEvidence>();
        const previews = rowsOf(await readTool(client, "find_notes", { lead_id: leadId }));
        const notes = new Map<string, Row>();
        for (const row of previews) {
          const id = string(row.id);
          if (id && (row.lead_id == null || row.lead_id === leadId)) notes.set(id, row);
        }
        const timestamp = (row: Row) => Date.parse(dateOf(row) ?? "") || 0;
        const ids = [...notes].sort(([, a], [, b]) => timestamp(b) - timestamp(a))
          .slice(0, 15).map(([id]) => id);
        if (ids.length) {
          const full = rowsOf(await readTool(client, "fetch_objects", { object_ids: ids }));
          for (const row of full) {
            const id = string(row.id);
            if (!id || !ids.includes(id) || (row.lead_id != null && row.lead_id !== leadId)) continue;
            const preview = notes.get(id)!;
            const date = dateOf(row) ?? dateOf(preview);
            const text = string(row.note) ?? string(row.text) ?? string(preview.note);
            if (!date || !text) continue;
            evidence.set(id, {
              id, leadId, kind: "note", date, text,
              author: string(row.user_name ?? preview.user_name),
              contactId: string(row.contact_id ?? preview.contact_id),
            });
          }
        }
        const activities = rowsOf(await readTool(client, "find_activities", {
          lead_ids: [leadId],
          activity_types: ["activity.email", "activity.call", "activity.meeting", "activity.sms"],
        }));
        for (const row of activities) {
          const id = string(row.id);
          const kind = activityKind(row);
          // Preview rows carry fields in the fixed order activity_at, lead_id, title.
          const fields = Array.isArray(row.fields) ? row.fields : [];
          const text = string(row.title) ?? string(fields[2]);
          const date = dateOf(row) ?? dateOf({ activity_at: fields[0] });
          if (!id || !kind || !text || !date || ref(row.lead_id ?? fields[1]) !== leadId) continue;
          evidence.set(id, {
            id, leadId, kind, text, date,
            author: string(row.user_name), contactId: string(row.contact_id),
          });
        }
        return [...evidence.values()];
      });
    },
  };
}
