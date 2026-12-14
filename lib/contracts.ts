import type { z } from "zod";
import type { Clock } from "./policy/clock";
export type Lead = { id: string; name: string; domain: string | null };
export type Contact = { id: string; leadId: string; name: string; title: string | null; phone: string | null; email: string | null; doNotContact: boolean };
export type CloseEvidence = { id: string; leadId: string; kind: "note" | "email" | "call" | "task"; date: string; author: string | null; contactId: string | null; text: string };
export type MarketEvent = { id: string; companyId: string; kind: "product_launch" | "facility_opening" | "expansion" | "other"; date: string; observedAt: string; headline: string; source: string; url: string | null };
export type CompanyMatch = { status: "matched"; companyId: string; name: string; domain: string } | { status: "ambiguous" | "none" | "unavailable"; reason: string };
export interface CloseReader { listLeads(limit: number): Promise<Lead[]>; history(leadId: string): Promise<CloseEvidence[]>; contacts(leadId: string): Promise<Contact[]> }
export interface ZoomInfoReader { matchCompany(lead: Lead): Promise<CompanyMatch>; matchByName?(lead: Lead): Promise<CompanyMatch>; recentEvents(companyId: string, sinceIso: string): Promise<MarketEvent[]> }
export interface Model { text(input: { system: string; prompt: string }): Promise<string>; object<T>(input: { system: string; prompt: string; schema: z.ZodType<T> }): Promise<T> }
export type CallCard = { lead: Lead; objection: CloseEvidence; event: MarketEvent; contact: Contact | null; why: string; opener: string };
export type DemoSession = { motion: string; turns: { role: "rep" | "candidate"; text: string }[] };
export type ThreadState = { mode: "normal" | "demo"; lastCards: CallCard[]; active: CallCard | null; demo: DemoSession | null };
export type Providers = { close: CloseReader; zoominfo: ZoomInfoReader; model: Model; clock: Clock };
export type Turn = { text: string; state: ThreadState; providers: Providers };
export type Reply = { texts: string[]; state: ThreadState };
export interface Demo { id: string; match(turn: Turn): boolean; handle(turn: Turn): Promise<Reply> }
export const EMPTY_STATE: ThreadState = { mode: "normal", lastCards: [], active: null, demo: null };
// Synthetic scenario shared by every fixture. Dates are ISO. "Now" in fixture runs is SCENARIO.now.
export const SCENARIO = {
  now: "2026-12-15T15:00:00.000Z",
  meridian: { leadId: "lead_meridian", companyId: "zi_meridian", domain: "meridianrecruiting.example", name: "Meridian Recruiting" },
  beacon: { leadId: "lead_beacon", companyId: "zi_beacon", domain: "beaconfreight.example", name: "Beacon Freight" },
} as const;
