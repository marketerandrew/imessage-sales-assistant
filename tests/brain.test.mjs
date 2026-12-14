import assert from "node:assert/strict";
import test from "node:test";
import { SCENARIO } from "../lib/contracts.ts";
import { fixedClock } from "../lib/policy/clock.ts";
import { fixtureModel } from "../lib/providers/model/index.ts";
import { buildCallCards } from "../lib/brain/cards.ts";
import { renderCards, whyProduct } from "../lib/brain/render.ts";

const { leadId, companyId, name, domain } = SCENARIO.meridian;
const lead = { id: leadId, name, domain };
const objection = {
  id: "note", leadId, kind: "call", date: "2026-12-01", author: null,
  contactId: "speaker", text: "Our employees already have a screening tool.",
};
const launch = {
  id: "launch", companyId, kind: "product_launch", date: "2026-12-10",
  observedAt: SCENARIO.now, headline: "Meridian launches a hiring portal",
  source: "fixture", url: null,
};
const contact = {
  id: "speaker", leadId, name: "Portal team", title: null, email: null,
  phone: "+12025550100", doNotContact: false,
};
const alternate = { ...contact, id: "alternate", name: "Other team", phone: "+12025550101" };
const pick = {
  objectionId: objection.id, eventId: launch.id, contactId: null, why: "The portal serves customers.",
  opener: "How do customers screen applicants in the portal?",
};

function providers({ events = [launch], contacts = [alternate, contact], answer = pick } = {}) {
  return {
    clock: fixedClock(new Date(SCENARIO.now)),
    close: {
      async listLeads(limit) { assert.equal(limit, 20); return [lead]; },
      async history(id) { assert.equal(id, leadId); return [objection]; },
      async contacts(id) { assert.equal(id, leadId); return contacts; },
    },
    zoominfo: {
      async matchCompany(input) {
        assert.deepEqual(input, lead);
        return { status: "matched", companyId, name, domain };
      },
      async recentEvents(id, since) {
        assert.equal(id, companyId);
        assert.equal(since, "2026-11-15T15:00:00.000Z");
        return events;
      },
    },
    model: fixtureModel(({ prompt, schema }) => {
      assert.ok(prompt.includes(objection.text));
      assert.ok(prompt.includes(launch.headline));
      assert.ok(!prompt.includes(contact.phone));
      return schema ? answer : pick.opener;
    }),
  };
}

test("Meridian pairs the launch with the objection and prefers its speaker", async () => {
  const readers = providers();
  const cards = await buildCallCards(readers);
  assert.deepEqual(cards, [{ lead, objection, event: launch, contact, why: pick.why, opener: pick.opener }]);
  const bubbles = renderCards(cards);
  assert.ok(bubbles.length >= 3 && bubbles.every(bubble => bubble.length <= 280 && !bubble.includes("—")));
  assert.equal(bubbles.at(-1), pick.opener);
  const rendered = bubbles.join("\n");
  for (const part of [name, "Dec 1", objection.text, "Dec 10", launch.headline,
    contact.name, "(202) 555-0100", pick.why]) assert.ok(rendered.includes(part), part);
  const explanation = (await whyProduct(cards[0], readers.model)).join("\n");
  for (const part of ["seat", "Dec 1", objection.text, launch.headline, "don't know", "budget", pick.opener]) {
    assert.ok(explanation.includes(part), part);
  }
});

test("no launch, no selection or unverifiable evidence produces no card", async () => {
  for (const options of [
    { events: [] }, { answer: null },
    { answer: { ...pick, objectionId: "missing" } },
    { answer: { ...pick, eventId: "missing" } },
    { events: [{ ...launch, date: objection.date }] },
    { events: [{ ...launch, date: "2026-11-30" }] },
  ]) assert.deepEqual(await buildCallCards(providers(options)), []);
  assert.match(renderCards([]).join(), /Nothing lines up/);
});

test("do-not-contact and missing phones fall back to an eligible contact or null", async () => {
  const blocked = { ...contact, doNotContact: true };
  const unlisted = { ...alternate, phone: null };
  const [card] = await buildCallCards(providers({ contacts: [blocked, unlisted, alternate] }));
  assert.deepEqual(card.contact, alternate);
  const cards = await buildCallCards(providers({ contacts: [blocked, unlisted] }));
  assert.equal(cards[0].contact, null);
  assert.ok(!renderCards(cards).join().includes("555-0100"));
});
