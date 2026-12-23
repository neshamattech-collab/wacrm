const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

/** WhatsApp sends numbers as digits only (no "+"), so we normalise everything to that. */
export const digits = (p) => String(p ?? '').replace(/\D/g, '');

export function loadConfig(env = process.env) {
  const missing = [];
  const req = (k) => {
    if (!env[k]) missing.push(k);
    return env[k];
  };

  const model = env.CLAUDE_MODEL || 'claude-opus-5-5';
  const cfg = {
    port: Number(env.PORT || 3000),
    dbPath: env.DB_PATH || './data/bot.db',
    retentionDays: Number(env.RETENTION_DAYS || 90),
    timezone: env.TIMEZONE || 'Asia/Jerusalem',
    wa: {
      token: req('WHATSAPP_TOKEN'),
      phoneNumberId: req('WHATSAPP_PHONE_NUMBER_ID'),
      appSecret: req('WHATSAPP_APP_SECRET'),
      verifyToken: req('WHATSAPP_VERIFY_TOKEN'),
      apiVersion: env.WHATSAPP_API_VERSION || 'v23.0',
      graphBase: env.WHATSAPP_GRAPH_BASE || 'https://graph.facebook.com',
    },
    internalApiToken: req('INTERNAL_API_TOKEN'),
    adminPhones: list(env.ADMIN_PHONES).map(digits),
    claude: {
      model,
      effort: env.CLAUDE_EFFORT || 'low',
      maxTokens: Number(env.CLAUDE_MAX_TOKENS || 1500),
      // Server-side refusal fallback is only offered for some models.
      fallbacks: env.CLAUDE_FALLBACKS !== 'off' && /^claude-(fable-5|opus-5|sonnet-5-5)/.test(model),
    },
    links: {
      signup: env.SIGNUP_URL || 'https://neshamatech.com',
    },
    rateLimit: {
      max: Number(env.RATE_LIMIT_MAX || 30),
      windowMs: Number(env.RATE_LIMIT_WINDOW_MIN || 60) * 60_000,
    },
    humanTakeoverHours: Number(env.HUMAN_TAKEOVER_HOURS || 12),
    platform: {
      baseUrl: env.PLATFORM_API_URL || '',
      token: env.PLATFORM_API_TOKEN || '',
    },
    templates: {
      // Business-initiated messages (outside the 24h window) must use templates approved by Meta.
      suggestion: { he: env.SUGGESTION_TEMPLATE_HE, en: env.SUGGESTION_TEMPLATE_EN },
      adminAlert: env.ADMIN_ALERT_TEMPLATE
        ? { name: env.ADMIN_ALERT_TEMPLATE, lang: env.ADMIN_ALERT_TEMPLATE_LANG || 'he' }
        : null,
      notifyAllowed: list(env.NOTIFY_TEMPLATES),
    },
    eventsFile: env.EVENTS_FILE || './knowledge/events.json',
    knowledgeFile: env.KNOWLEDGE_FILE || './knowledge/neshamatech.md',
  };

  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  return cfg;
}
