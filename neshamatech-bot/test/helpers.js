import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';

export const ENV = {
  WHATSAPP_TOKEN: 't',
  WHATSAPP_PHONE_NUMBER_ID: '123',
  WHATSAPP_APP_SECRET: 'appsecret',
  WHATSAPP_VERIFY_TOKEN: 'verify-me',
  INTERNAL_API_TOKEN: 'internal-secret',
  ADMIN_PHONES: '+972 50-000-0000',
  SUGGESTION_TEMPLATE_HE: 'suggestion_he',
  SUGGESTION_TEMPLATE_EN: 'suggestion_en',
  NOTIFY_TEMPLATES: 'event_reminder_he',
  EVENTS_FILE: './test/events.fixture.json',
  KNOWLEDGE_FILE: './knowledge/neshamatech.md',
};

export function fakeWa() {
  const sent = [];
  return {
    sent,
    sendText: async (to, text) => void sent.push({ kind: 'text', to, text }),
    sendButtons: async (to, text, buttons) => void sent.push({ kind: 'buttons', to, text, buttons }),
    sendTemplate: async (to, name, lang, params, payloads) => void sent.push({ kind: 'template', to, name, lang, params, payloads }),
    markReadTyping: async () => {},
  };
}

export function makeApp({ brainReply, platform, env = {} } = {}) {
  const cfg = loadConfig({ ...ENV, ...env });
  const db = openDb(':memory:');
  const wa = fakeWa();
  const brainCalls = [];
  const brain = {
    reply: async (args) => {
      brainCalls.push(args);
      return brainReply ? brainReply(args) : { text: 'bot-reply' };
    },
  };
  const plat = platform ?? { connected: false, recordSuggestionResponse: async () => ({ ok: true }), getUserStatus: async () => ({ connected: false }) };
  const quiet = { info() {}, warn() {}, error() {} };
  const server = createApp({ cfg, db, wa, brain, platform: plat, log: quiet });
  return { cfg, db, wa, brain, brainCalls, ...server };
}

export const sign = (body, secret = ENV.WHATSAPP_APP_SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

export function textPayload(from, id, body, name = 'Dana') {
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, type: 'text', text: { body } }] } }] }],
  };
}

export function buttonPayload(from, id, buttonId) {
  return {
    entry: [{ changes: [{ value: { contacts: [], messages: [{ id, from, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: buttonId, title: 'x' } } }] } }] }],
  };
}

/** Start the express app on an ephemeral port. */
export async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

export async function postWebhook(base, payload, { secret } = {}) {
  const body = JSON.stringify(payload);
  return fetch(`${base}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body, secret) }, body });
}
