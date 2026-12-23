import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, listen, postWebhook, textPayload, buttonPayload, sign } from './helpers.js';
import { verifySignature, extractMessages, chunkText } from '../src/whatsapp.js';

test('verifySignature accepts a valid HMAC and rejects bad ones', () => {
  const body = Buffer.from('{"a":1}');
  assert.equal(verifySignature(body, sign(body), 'appsecret'), true);
  assert.equal(verifySignature(body, sign(body, 'other'), 'appsecret'), false);
  assert.equal(verifySignature(body, undefined, 'appsecret'), false);
  assert.equal(verifySignature(body, 'sha256=abc', 'appsecret'), false);
});

test('extractMessages handles text, interactive, template-button and ignores statuses', () => {
  const payload = {
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: '972501', profile: { name: 'Noa' } }],
      statuses: [{ id: 'x', status: 'delivered' }],
      messages: [
        { id: '1', from: '972501', type: 'text', text: { body: 'שלום' } },
        { id: '2', from: '972501', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'sug:yes:9', title: 'Interested' } } },
        { id: '3', from: '972501', type: 'button', button: { payload: 'sug:no:9', text: 'Not now' } },
        { id: '4', from: '972501', type: 'audio' },
      ],
    } }] }],
  };
  const m = extractMessages(payload);
  assert.equal(m.length, 4);
  assert.deepEqual([m[0].text, m[0].name], ['שלום', 'Noa']);
  assert.equal(m[1].buttonId, 'sug:yes:9');
  assert.equal(m[2].buttonId, 'sug:no:9');
  assert.equal(m[3].text, null);
});

test('chunkText splits long text under the limit without losing content', () => {
  const para = 'word '.repeat(300).trim();
  const text = [para, para, para].join('\n\n');
  const parts = chunkText(text, 1000);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
});

test('GET /webhook verification handshake', async () => {
  const { app } = makeApp();
  const { base, close } = await listen(app);
  try {
    const ok = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=4242`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), '4242');
    const bad = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`);
    assert.equal(bad.status, 403);
  } finally { await close(); }
});

test('POST /webhook rejects a bad signature and never calls the brain', async () => {
  const t = makeApp();
  const { base, close } = await listen(t.app);
  try {
    const res = await postWebhook(base, textPayload('972501111111', 'm1', 'hi'), { secret: 'wrong' });
    assert.equal(res.status, 401);
    await t.idle();
    assert.equal(t.brainCalls.length, 0);
  } finally { await close(); }
});

test('a text message gets a reply, history is stored, duplicates are ignored', async () => {
  const t = makeApp();
  const { base, close } = await listen(t.app);
  try {
    const p = textPayload('972501111111', 'm1', 'שלום, איך זה עובד?');
    assert.equal((await postWebhook(base, p)).status, 200);
    assert.equal((await postWebhook(base, p)).status, 200); // Meta redelivery
    await t.idle();
    assert.equal(t.brainCalls.length, 1);
    assert.equal(t.brainCalls[0].userText, 'שלום, איך זה עובד?');
    assert.deepEqual(t.brainCalls[0].history, []);
    assert.deepEqual(t.wa.sent.map((s) => [s.to, s.text]), [['972501111111', 'bot-reply']]);
    assert.equal(t.db.getUser('972501111111').lang, 'he');

    await postWebhook(base, textPayload('972501111111', 'm2', 'and the price?'));
    await t.idle();
    assert.deepEqual(t.brainCalls[1].history.map((h) => h.role), ['user', 'assistant']);
  } finally { await close(); }
});

test('STOP opts out without calling the brain; START opts back in', async () => {
  const t = makeApp();
  await t.handleInbound({ id: 'a', from: '972502222222', name: null, type: 'text', text: 'הפסק' });
  assert.equal(t.db.getUser('972502222222').opted_out, 1);
  assert.equal(t.brainCalls.length, 0);
  await t.handleInbound({ id: 'b', from: '972502222222', name: null, type: 'text', text: 'START' });
  assert.equal(t.db.getUser('972502222222').opted_out, 0);
});

test('non-text messages get a polite text-only reply', async () => {
  const t = makeApp();
  await t.handleInbound({ id: 'v1', from: '972503333333', name: null, type: 'audio', text: null, buttonId: null });
  assert.equal(t.brainCalls.length, 0);
  assert.match(t.wa.sent[0].text, /טקסט/);
});

test('escalation pauses the bot, forwards user messages to admins, /reply and /resume work', async () => {
  const t = makeApp({
    brainReply: async ({ phone, ctx }) => {
      await ctx.escalate(phone, 'payment', 'Card was declined');
      return { text: 'The team will get back to you.' };
    },
  });
  const user = '972504444444';
  const admin = '972500000000';

  await t.handleInbound({ id: '1', from: user, name: 'Dina', type: 'text', text: 'my card fails' });
  assert.equal(t.db.openEscalations().length, 1);
  const alert = t.wa.sent.find((s) => s.to === admin);
  assert.match(alert.text, /\[payment\]/);
  assert.match(alert.text, /Card was declined/);

  // bot is now quiet; the user's next message goes to the admin
  t.wa.sent.length = 0;
  await t.handleInbound({ id: '2', from: user, name: 'Dina', type: 'text', text: 'hello?' });
  assert.equal(t.brainCalls.length, 1);
  assert.equal(t.wa.sent.length, 1);
  assert.equal(t.wa.sent[0].to, admin);
  assert.match(t.wa.sent[0].text, /hello\?/);

  // admin replies through the bot
  t.wa.sent.length = 0;
  await t.handleInbound({ id: '3', from: admin, name: null, type: 'text', text: `/reply ${user} Hi, this is Eytan` });
  assert.deepEqual(t.wa.sent[0], { kind: 'text', to: user, text: 'Hi, this is Eytan' });

  // admin hands back to bot
  await t.handleInbound({ id: '4', from: admin, name: null, type: 'text', text: `/resume ${user}` });
  assert.equal(t.db.openEscalations().length, 0);
  await t.handleInbound({ id: '5', from: user, name: null, type: 'text', text: 'thanks' });
  assert.equal(t.brainCalls.length, 2);
});

test('admin commands are ignored from non-admin numbers', async () => {
  const t = makeApp();
  await t.handleInbound({ id: '1', from: '972505555555', name: null, type: 'text', text: '/open' });
  assert.equal(t.brainCalls.length, 1); // treated as an ordinary message
});

test('brain failure escalates and tells the user', async () => {
  const t = makeApp({ brainReply: async () => { throw new Error('API down'); } });
  await t.handleInbound({ id: '1', from: '972506666666', name: null, type: 'text', text: 'hello' });
  assert.equal(t.db.openEscalations().length, 1);
  assert.ok(t.wa.sent.some((s) => s.to === '972506666666'));
});

test('rate limit warns once, then drops', async () => {
  const t = makeApp({ env: { RATE_LIMIT_MAX: '2' } });
  for (let i = 0; i < 5; i++) await t.handleInbound({ id: `r${i}`, from: '972507777777', name: null, type: 'text', text: `msg ${i}` });
  assert.equal(t.brainCalls.length, 2);
  assert.equal(t.wa.sent.length, 3); // 2 replies + 1 "busy"
});

test('suggestion API: auth, window logic, templates, idempotency, opt-out', async () => {
  const t = makeApp();
  const { base, close } = await listen(t.app);
  const call = (body, token = 'internal-secret') =>
    fetch(`${base}/api/suggestions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  try {
    assert.equal((await call({}, 'wrong')).status, 401);
    assert.equal((await call({ suggestionId: 'bad id!', phone: '1', text: 'x' })).status, 400);

    // user never wrote to us: must use the approved template
    let r = await call({ suggestionId: 's1', phone: '+972 52-111-1111', lang: 'he', text: 'הצעה חדשה' });
    assert.equal(r.status, 202);
    assert.deepEqual(t.wa.sent.at(-1), { kind: 'template', to: '972521111111', name: 'suggestion_he', lang: 'he', params: ['הצעה חדשה'], payloads: ['sug:yes:s1', 'sug:no:s1'] });

    assert.equal((await (await call({ suggestionId: 's1', phone: '972521111111', lang: 'he', text: 'x' })).json()).status, 'duplicate');

    // user wrote recently: interactive buttons
    t.db.touchUser('972522222222', null);
    r = await call({ suggestionId: 's2', phone: '972522222222', lang: 'en', text: 'New suggestion' });
    assert.equal(r.status, 202);
    const last = t.wa.sent.at(-1);
    assert.equal(last.kind, 'buttons');
    assert.deepEqual(last.buttons.map((b) => b.id), ['sug:yes:s2', 'sug:no:s2']);

    // opted out
    t.db.touchUser('972523333333', null);
    t.db.setOptOut('972523333333', true);
    assert.equal((await call({ suggestionId: 's3', phone: '972523333333', lang: 'he', text: 'x' })).status, 409);
  } finally { await close(); }
});

test('suggestion yes/no buttons: recorded once, only for the right phone', async () => {
  const recorded = [];
  const platform = { connected: true, getUserStatus: async () => ({}), recordSuggestionResponse: async (r) => (recorded.push(r), { ok: true }) };
  const t = makeApp({ platform });
  t.db.touchUser('972524444444', null);
  t.db.createSuggestion('s9', '972524444444', 'en');

  // someone else tapping a forwarded button
  await t.handleInbound({ id: 'x1', from: '972529999999', name: null, type: 'interactive', text: 'x', buttonId: 'sug:yes:s9' });
  assert.equal(recorded.length, 0);

  await t.handleInbound({ id: 'x2', from: '972524444444', name: null, type: 'interactive', text: 'x', buttonId: 'sug:yes:s9' });
  assert.deepEqual(recorded, [{ suggestionId: 's9', phone: '972524444444', response: 'yes' }]);
  assert.equal(t.db.getSuggestion('s9').status, 'yes');
  assert.match(t.wa.sent.at(-1).text, /interested/i);

  await t.handleInbound({ id: 'x3', from: '972524444444', name: null, type: 'interactive', text: 'x', buttonId: 'sug:no:s9' });
  assert.equal(recorded.length, 1); // second answer not recorded
  assert.equal(t.db.getSuggestion('s9').status, 'yes');
  assert.equal(t.brainCalls.length, 0);
});

test('a platform failure on yes/no keeps the suggestion answerable', async () => {
  const platform = { connected: true, getUserStatus: async () => ({}), recordSuggestionResponse: async () => { throw new Error('boom'); } };
  const t = makeApp({ platform });
  t.db.touchUser('972525555555', null);
  t.db.createSuggestion('s7', '972525555555', 'he');
  await t.handleInbound({ id: 'y1', from: '972525555555', name: null, type: 'interactive', text: 'x', buttonId: 'sug:yes:s7' });
  assert.equal(t.db.getSuggestion('s7').status, 'sent');
});

test('notify API only allows whitelisted templates', async () => {
  const t = makeApp();
  const { base, close } = await listen(t.app);
  const call = (body) => fetch(`${base}/api/notify`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer internal-secret' }, body: JSON.stringify(body) });
  try {
    assert.equal((await call({ phone: '972526666666', template: 'anything_else' })).status, 400);
    const ok = await call({ phone: '972526666666', template: 'event_reminder_he', lang: 'he', params: ['מחר ב-20:00'] });
    assert.equal(ok.status, 202);
    assert.equal(t.wa.sent.at(-1).name, 'event_reminder_he');
  } finally { await close(); }
});
