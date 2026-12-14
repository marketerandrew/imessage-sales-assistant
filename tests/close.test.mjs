import assert from 'node:assert/strict';
import test from 'node:test';
import { SCENARIO } from '../lib/contracts.ts';
import { fixtureClose, liveClose, readTool } from '../lib/providers/close/index.ts';

const opts = { apiKey: 'fixture-only', smartViewId: 'view_fixture' };
const query = { territory: 'fixture' };

function fakeMcp(t, responses) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://mcp.close.com/mcp');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Close-API-Key'), opts.apiKey);
    assert.equal(headers.get('Close-Scope'), 'mcp.read');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { method, id, params } = JSON.parse(init.body);
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    let result;
    if (method === 'initialize') {
      result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
    } else {
      assert.equal(method, 'tools/call');
      calls.push(params);
      assert.ok(Object.hasOwn(responses, params.name));
      const data = responses[params.name];
      result = params.name === 'fetch_smart_view' ? { structuredContent: data, content: [] } : { content: [{ type: 'text', text: JSON.stringify(data) }] };
    }
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  return calls;
}

test('fixture links the old objection and email thread to one eligible revenue contact', async () => {
  const close = fixtureClose();
  const [meridian, beacon] = await close.listLeads(10);
  assert.deepEqual([meridian, beacon], [SCENARIO.meridian, SCENARIO.beacon].map(({ leadId: id, name, domain }) => ({ id, name, domain })));
  assert.deepEqual(await close.listLeads(1), [meridian]);
  const people = await close.contacts(meridian.id);
  assert.equal(people.filter(c => !c.doNotContact).length, 2);
  assert.equal(people.filter(c => c.doNotContact).length, 1);
  const person = people.find(c => !c.doNotContact && /Revenue/.test(c.title));
  assert.match(person.phone, /55501\d\d$/);
  const history = await close.history(meridian.id);
  assert.ok(history.every(row => row.leadId === meridian.id && row.contactId === person.id));
  assert.equal(history.filter(row => row.kind === 'email').length, 2);
  const note = history.find(row => row.kind === 'note');
  assert.equal(note.text, 'We want to keep our existing messaging provider for the sales team.');
  assert.equal(note.date, '2026-06-15T15:00:00.000Z');
  assert.equal((await close.contacts(beacon.id)).length, 1);
  const [other] = await close.history(beacon.id);
  assert.equal(other.leadId, beacon.id);
  assert.doesNotMatch(other.text, /messaging/);
});

test('only read tools and a configured view are accepted before I/O', async () => {
  let sent = false;
  await assert.rejects(readTool({ callTool() { sent = true; } }, 'create_note', {}), /not allowed/);
  assert.equal(sent, false);
  for (const smartViewId of [undefined, '', '  ']) assert.throws(() => liveClose({ ...opts, smartViewId }), /Smart View/);
});

test('MCP reads only the selected view, caps requests and results, and maps scoped rows', async t => {
  const data = Array.from({ length: 24 }, (_, i) => ({
    id: `fixture_${i}`, type: 'lead', fields: ['Example', 'https://www.fixture.example/about'],
  }));
  const lead_id = data[0].id;
  const notePreview = { id: 'note', lead_id, date_created: SCENARIO.now, note: 'Fixture note' };
  const calls = fakeMcp(t, {
    fetch_smart_view: { id: opts.smartViewId, object_type: 'lead', query },
    list_objects: { data },
    find_contacts: {
      data: [{
        id: 'person',
        fields: ['Example', null, '+12025550105', null, `ref:${lead_id}`],
        do_not_contact: true,
      }],
    },
    find_notes: { data: [notePreview, { ...notePreview, id: 'unrelated', lead_id: 'outside' }] },
    fetch_objects: { data: [notePreview] },
    find_activities: {
      data: [{ id: 'email', type: 'activity.email', fields: [SCENARIO.now, `ref:${lead_id}`, 'Reply'], contact_id: 'person' }],
    },
  });
  const close = liveClose(opts);
  assert.deepEqual(await close.listLeads(-1), []);
  assert.equal((await close.listLeads(99)).length, 20);
  assert.deepEqual(calls[0], { name: 'fetch_smart_view', arguments: { id: opts.smartViewId, include_query: true } });
  assert.equal(calls[1].name, 'list_objects');
  assert.deepEqual(calls[1].arguments.include_types, ['lead']);
  assert.equal(calls[1].arguments.limit, 20);
  assert.deepEqual(await close.listLeads(1), [{ id: lead_id, name: 'Example', domain: 'fixture.example' }]);
  assert.equal(calls[3].arguments.limit, 1);
  await assert.rejects(close.contacts(data[1].id), /outside/);
  await assert.rejects(close.history('outside'), /outside/);
  assert.equal(calls.length, 4);
  assert.deepEqual(await close.contacts(lead_id), [{ id: 'person', leadId: lead_id, name: 'Example', title: null, doNotContact: true, phone: '+12025550105', email: null }]);
  assert.deepEqual((await close.history(lead_id)).map(r => [r.kind, r.text, r.contactId]), [['note', 'Fixture note', null], ['email', 'Reply', 'person']]);
  assert.deepEqual(calls.slice(4).map(c => c.name), ['find_contacts', 'find_notes', 'fetch_objects', 'find_activities']);
});

test('no list request for missing or non-lead Smart Views', async t => {
  const responses = {};
  const calls = fakeMcp(t, responses);
  for (const view of [{}, { id: 'wrong_view', object_type: 'lead' }, { id: opts.smartViewId, object_type: 'contact' }]) {
    responses.fetch_smart_view = view;
    await assert.rejects(liveClose(opts).listLeads(5), /Close Smart View|lead Smart View/);
  }
  assert.deepEqual(calls.map(c => c.name), Array(3).fill('fetch_smart_view'));
});
