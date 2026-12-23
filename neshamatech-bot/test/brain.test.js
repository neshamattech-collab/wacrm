import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { Brain } from '../src/brain.js';
import { buildSystemPrompt } from '../src/prompt.js';
import { upcomingEvents } from '../src/events.js';
import { ENV } from './helpers.js';

const cfg = loadConfig(ENV);
const quiet = { info() {}, warn() {}, error() {} };

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (p) => (calls.push(structuredClone(p)), responses.shift()) } },
  };
}
const msg = (content, stop_reason) => ({ content, stop_reason, usage: {} });

function setup(responses, cfgOverride = cfg) {
  const client = fakeClient(responses);
  const db = openDb(':memory:');
  const escalations = [];
  const ctx = {
    db, cfg: cfgOverride,
    platform: { getUserStatus: async () => ({ connected: true, registered: true, plan: 'free' }) },
    escalate: async (...a) => void escalations.push(a),
  };
  return { client, db, ctx, escalations, brain: new Brain({ client, cfg: cfgOverride, systemPrompt: 'SYS', log: quiet }) };
}

test('plain answer: one call, text returned, request shape is right', async () => {
  const { brain, client, ctx } = setup([msg([{ type: 'text', text: 'שלום! איך אפשר לעזור?' }], 'end_turn')]);
  const out = await brain.reply({ phone: '1', history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }], userText: 'מה המחיר?', ctx });
  assert.equal(out.text, 'שלום! איך אפשר לעזור?');
  const p = client.calls[0];
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(p.output_config.effort, 'low');
  assert.equal(p.thinking, undefined); // thinking is always on for this model; must not be sent
  assert.equal(p.tool_choice, undefined); // forced tool use is rejected by this model
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(p.fallbacks, 'default');
  assert.equal(p.system[0].cache_control.type, 'ephemeral');
  assert.equal(p.tools.length, 4);
  assert.ok(p.tools.every((t) => t.strict === true && t.input_schema.additionalProperties === false));
  assert.equal(p.messages.length, 3);
  assert.equal(p.messages.at(-1).content[1].text, 'מה המחיר?');
});

test('tool loop: tool_use -> tool_result (single user message) -> final text', async () => {
  const { brain, client, ctx } = setup([
    msg([{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'get_upcoming_events', input: {} }, { type: 'tool_use', id: 't2', name: 'lookup_my_status', input: {} }], 'tool_use'),
    msg([{ type: 'text', text: 'There is one event.' }], 'end_turn'),
  ]);
  const out = await brain.reply({ phone: '9725', history: [], userText: 'any events?', ctx });
  assert.equal(out.text, 'There is one event.');
  const second = client.calls[1].messages;
  const assistant = second.at(-2);
  assert.equal(assistant.role, 'assistant');
  assert.equal(assistant.content[0].type, 'thinking'); // replayed unchanged within the loop
  const results = second.at(-1);
  assert.equal(results.role, 'user');
  assert.deepEqual(results.content.map((r) => r.tool_use_id), ['t1', 't2']); // both results in ONE message
  assert.match(results.content[0].content, /Future event/);
  assert.doesNotMatch(results.content[0].content, /Past event/);
  assert.match(results.content[1].content, /"plan":"free"/);
});

test('escalate_to_human runs the escalation callback; unknown category becomes other', async () => {
  const { brain, ctx, escalations } = setup([
    msg([{ type: 'tool_use', id: 't1', name: 'escalate_to_human', input: { category: 'bogus', summary: 'wants refund' } }], 'tool_use'),
    msg([{ type: 'text', text: 'Passed to the team.' }], 'end_turn'),
  ]);
  const out = await brain.reply({ phone: '9725', history: [], userText: 'refund please', ctx });
  assert.equal(out.text, 'Passed to the team.');
  assert.deepEqual(escalations, [['9725', 'other', 'wants refund']]);
});

test('a failing tool is reported to the model as an error result, not thrown', async () => {
  const { brain, client, ctx } = setup([
    msg([{ type: 'tool_use', id: 't1', name: 'lookup_my_status', input: {} }], 'tool_use'),
    msg([{ type: 'text', text: "I can't check that right now." }], 'end_turn'),
  ]);
  ctx.platform.getUserStatus = async () => { throw new Error('platform down'); };
  const out = await brain.reply({ phone: '1', history: [], userText: 'status?', ctx });
  assert.match(out.text, /can't check/);
  const r = client.calls[1].messages.at(-1).content[0];
  assert.equal(r.is_error, true);
});

test('refusal and runaway loops return no text with a reason', async () => {
  let s = setup([msg([], 'refusal')]);
  assert.deepEqual(await s.brain.reply({ phone: '1', history: [], userText: 'x', ctx: s.ctx }), { text: null, reason: 'refusal' });

  const loop = () => msg([{ type: 'tool_use', id: 't', name: 'get_upcoming_events', input: {} }], 'tool_use');
  s = setup(Array.from({ length: 10 }, loop));
  assert.equal((await s.brain.reply({ phone: '1', history: [], userText: 'x', ctx: s.ctx })).reason, 'exhausted');
});

test('fallback params are omitted for models that do not support them', async () => {
  const c = loadConfig({ ...ENV, CLAUDE_MODEL: 'claude-haiku-5-5' });
  const { brain, client, ctx } = setup([msg([{ type: 'text', text: 'ok' }], 'end_turn')], c);
  await brain.reply({ phone: '1', history: [], userText: 'x', ctx });
  assert.equal(client.calls[0].fallbacks, undefined);
  assert.equal(client.calls[0].betas, undefined);
});

test('system prompt contains the rules and the knowledge base', () => {
  const p = buildSystemPrompt(cfg);
  assert.match(p, /Never share contact details/);
  assert.match(p, /1201/);
  assert.match(p, /1,200 NIS for 6 months/);
  assert.doesNotMatch(p, /\{\{/);
});

test('upcomingEvents filters past events and sorts by date; missing file is empty', () => {
  const ev = upcomingEvents('./test/events.fixture.json', 'Asia/Jerusalem');
  assert.deepEqual(ev.map((e) => e.id), ['earlier-future', 'future']);
  assert.deepEqual(upcomingEvents('./nope.json', 'Asia/Jerusalem'), []);
});
