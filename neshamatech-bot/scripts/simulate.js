// Chat with the real Claude brain in your terminal, without WhatsApp.
//   ANTHROPIC_API_KEY=... npm run simulate        (or run `ant auth login` first)
// Uses an in-memory database; "WhatsApp" sends are printed. Try Hebrew and English,
// ask about prices, events, payment problems, and say "I want to talk to a person".
import readline from 'node:readline/promises';
import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { Brain } from '../src/brain.js';
import { buildSystemPrompt } from '../src/prompt.js';
import { createApp } from '../src/server.js';

const cfg = loadConfig({
  WHATSAPP_TOKEN: 'x', WHATSAPP_PHONE_NUMBER_ID: 'x', WHATSAPP_APP_SECRET: 'x', WHATSAPP_VERIFY_TOKEN: 'x',
  INTERNAL_API_TOKEN: 'x', ADMIN_PHONES: '972500000000', ...process.env,
});
const print = (who, t) => console.log(`\n\x1b[36m${who}\x1b[0m ${t}\n`);
const wa = {
  sendText: async (to, text) => print(to === '972500000000' ? '[admin alert]' : 'bot:', text),
  sendButtons: async () => {}, sendTemplate: async () => {}, markReadTyping: async () => {},
};
const platform = {
  connected: false,
  getUserStatus: async () => ({ connected: true, registered: true, questionnaireCompleted: true, plan: 'free', suggestionsReceived: 4, lastSuggestionAt: '2026-12-14' }),
  recordSuggestionResponse: async () => ({ ok: true }),
};
const log = { info: () => {}, warn: console.warn, error: console.error };
const brain = new Brain({ client: new Anthropic(), cfg, systemPrompt: buildSystemPrompt(cfg), log });
const { handleInbound } = createApp({ cfg, db: openDb(':memory:'), wa, brain, platform, log });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Simulator: you are +972 54 000 0000. Ctrl+C to quit.');
let n = 0;
for (;;) {
  const text = await rl.question('you: ');
  await handleInbound({ id: `sim-${n++}`, from: '972540000000', name: 'Tester', type: 'text', text, buttonId: null });
}
