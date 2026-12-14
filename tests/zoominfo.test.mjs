import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SCENARIO } from "../lib/contracts.ts";
import { fixtureZoomInfo, liveZoomInfo } from "../lib/providers/zoominfo/index.ts";
import { discover } from "../lib/providers/zoominfo/discovery.ts";

const { meridian, beacon, now } = SCENARIO;
const lead = domain => ({ id: meridian.leadId, name: meridian.name, domain });
const yesterday = new Date(Date.parse(now) - 86_400_000).toISOString();

test("only a unique normalized website matches, regardless of lead name", async () => {
  const reader = fixtureZoomInfo();
  const result = await reader.matchCompany(lead(`https://WWW.${meridian.domain.toUpperCase()}/about`));
  assert.deepEqual(result, { status: "matched", name: meridian.name, domain: meridian.domain, companyId: meridian.companyId });
  for (const domain of [null, "unknown.example", `jobs.${meridian.domain}`, `${meridian.domain}.example`]) {
    assert.equal((await reader.matchCompany(lead(domain))).status, "none");
  }
  assert.equal((await reader.matchCompany(lead("shared.example"))).status, "ambiguous");
  assert.equal((await reader.matchCompany(lead(beacon.domain))).companyId, beacon.companyId);
});

test("launch toggle, company isolation and inclusive since cutoff", async () => {
  const reader = fixtureZoomInfo();
  const events = await reader.recentEvents(meridian.companyId, yesterday);
  assert.equal(events.length, 1);
  assert.equal(events[0].date, yesterday);
  assert.equal(events[0].kind, "product_launch");
  assert.equal(events[0].headline, "Meridian launches an AI assistant for recruiting teams.");
  assert.deepEqual(await reader.recentEvents(meridian.companyId, now), []);
  const quiet = fixtureZoomInfo({ withLaunch: false });
  assert.deepEqual(await quiet.recentEvents(meridian.companyId, yesterday), []);
  assert.deepEqual((await quiet.recentEvents(beacon.companyId, yesterday)).map(e => e.kind), ["other"]);
});

test("unknown and write names are refused before token retrieval", async () => {
  let calls = 0;
  const auth = { async getToken() { calls++; throw new Error("unexpected token request"); } };
  for (const name of ["redeem", "update_gtm_context", "upsert_audience", "search_companies_redeem", "unknown"]) {
    await assert.rejects(discover(auth, { name }), /not allowed/);
  }
  assert.equal(calls, 0);
});

test("mock MCP dispatch disables redemption and scopes signals to the matched company", async t => {
  const requests = [];
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "callTool", async request => {
    requests.push(request);
    if (request.name === "search_companies") {
      return {
        structuredContent: {
          data: [
            { id: "1001", attributes: { name: meridian.name, website: `https://${meridian.domain}/` } },
            { id: "1002", attributes: { name: beacon.name, website: beacon.domain } },
          ],
        },
      };
    }
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          results: [
            { company: { zoominfoCompanyId: "1001" }, signals: [{ signalType: "NEWS", date: yesterday, summary: "Award" }] },
            { company: { zoominfoCompanyId: "1002" }, signals: [{ signalType: "NEWS", date: yesterday, summary: "Other" }] },
          ],
        }),
      }],
    };
  });
  t.mock.method(Date.prototype, "toISOString", () => now);
  const reader = liveZoomInfo({ async getToken() { return "fixture"; } });
  const match = await reader.matchCompany(lead(meridian.domain));
  assert.equal(match.status, "matched");
  assert.equal(match.companyId, "1001");
  const events = await reader.recentEvents(match.companyId, yesterday);
  assert.deepEqual(events.map(e => e.companyId), ["1001"]);
  assert.equal(requests[0].name, "search_companies");
  assert.equal(requests[0].arguments.redeem, false);
  assert.equal(requests[1].name, "enrich_company_signals");
  assert.deepEqual(requests[1].arguments.zoominfoCompanyIds, [1001]);
});
