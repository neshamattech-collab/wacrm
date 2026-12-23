import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { WhatsAppClient } from './whatsapp.js';
import { PlatformClient } from './platform.js';
import { Brain } from './brain.js';
import { buildSystemPrompt } from './prompt.js';
import { createApp } from './server.js';

const log = {
  info: (m, d) => console.log(JSON.stringify({ level: 'info', m, ...d })),
  warn: (m, d) => console.warn(JSON.stringify({ level: 'warn', m, ...d })),
  error: (m, d) => console.error(JSON.stringify({ level: 'error', m, ...d })),
};

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const wa = new WhatsAppClient(cfg.wa);
const platform = new PlatformClient(cfg.platform);
const brain = new Brain({ client: new Anthropic(), cfg, systemPrompt: buildSystemPrompt(cfg), log });
const { app } = createApp({ cfg, db, wa, brain, platform, log });

// Privacy: do not keep conversations forever.
db.purge(cfg.retentionDays);
setInterval(() => db.purge(cfg.retentionDays), 24 * 3_600_000).unref();

app.listen(cfg.port, () => log.info('listening', { port: cfg.port, model: cfg.claude.model, platformConnected: platform.connected }));
